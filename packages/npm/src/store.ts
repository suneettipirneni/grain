import { sqlite, type BrowserDatabase } from "@graindoc/client/browser";
import { packageReader, type PackageReader } from "@graindoc/client/helpers";
import type { EntryPoint, PackageId, Release } from "@graindoc/model";
import { exactVersion, npmAddress, validEntry } from "./address.js";
import type { NpmMetadata } from "./database.js";

export { resolveNpmRelease } from "./registry.js";

export interface NpmSource {
  id: PackageId;
  entryPoint?: EntryPoint;
}

/** A cloneable pin. Keep the request separate from the entry selected by npm. */
export interface StoredNpmRelease {
  request: NpmSource;
  entryPoint?: EntryPoint;
  simplified: boolean;
}

type SQL = Parameters<typeof sqlite>[1];

function key({ id, entryPoint }: NpmSource) {
  const conditions = entryPoint?.conditions;
  return JSON.stringify([
    id.ecosystem,
    id.name,
    id.version,
    entryPoint?.path,
    conditions && [...conditions].sort(),
  ]);
}

export function sameNpmSource(a: NpmSource, b: NpmSource) {
  return key(a) === key(b);
}

function validate({ id, entryPoint }: NpmSource) {
  if (
    !npmAddress(id.name, id.version, id.ecosystem) ||
    !exactVersion(id.version) ||
    (entryPoint && !validEntry(entryPoint.path))
  ) {
    throw TypeError("Expected an exact npm release and a valid entry point");
  }
}

function pin(request: NpmSource, simplified: boolean, entries: EntryPoint[]): StoredNpmRelease {
  const point = request.entryPoint;
  // Never infer a variant from advertised entries or relax an explicit [].
  const useSaved =
    entries.length === 1 && point?.conditions === undefined && (!point || point.path === entries[0].path);
  return { request, simplified, entryPoint: useSaved ? entries[0] : point };
}

/** Open one immutable image per exact request and quality. Only import() can fetch npm. */
export function createNpmStore({
  name,
  loadSQL,
  minimumRelease,
}: {
  name: string;
  loadSQL: () => Promise<SQL>;
  minimumRelease?: Release;
}) {
  if (!name) throw TypeError("Expected a store name");
  let engine: Promise<SQL> | undefined;

  async function withFile<T>(
    source: NpmSource,
    simplified: boolean,
    run: (db: BrowserDatabase) => Promise<T>,
  ) {
    validate(source);
    engine ??= loadSQL().catch((error) => {
      engine = undefined;
      throw error;
    });
    const file = name + ":" + (simplified ? "basic:" : "") + key(source);
    const db = await sqlite(file, await engine);
    try {
      return await run(db);
    } finally {
      await db.close();
    }
  }

  function lookup(source: NpmSource, simplified: boolean) {
    return withFile(source, simplified, async (db) => {
      const info = await packageReader(db, source.id).getPackage();
      return info && pin(source, simplified, info.entries);
    });
  }

  async function find(source: NpmSource) {
    const request = structuredClone(source);
    return (await lookup(request, false)) ?? lookup(request, true);
  }

  async function importRelease(request: NpmSource, { retry = false } = {}) {
    const source = structuredClone(request);
    validate(source);
    async function prepare() {
      const saved = await find(source);
      if (saved && (!retry || !saved.simplified)) return saved;
      const { extract } = await import("./extract.js");
      const { id, entryPoint } = source;
      const model = await extract(id.name + "@" + id.version, entryPoint);
      const metadata = model.packages[0].extensions?.["grain.npm"] as NpmMetadata | undefined;
      const simplified = !!metadata?.simplified;
      if (simplified && saved) return saved;

      // Never replace a revision that a reader may still have pinned.
      return withFile(source, simplified, async (db) => {
        const reader = packageReader(db, id);
        const existing = await reader.getPackage();
        if (existing) return pin(source, simplified, existing.entries);
        await db.save(model);
        const info = await reader.getPackage();
        if (!info) throw Error("Could not read the saved npm release");
        return pin(source, simplified, info.entries);
      });
    }
    // Recheck storage after acquiring the lock, including imports from other tabs.
    return globalThis.navigator?.locks
      ? navigator.locks.request("import:" + key(source), prepare)
      : prepare();
  }

  function read<T>(
    release: StoredNpmRelease,
    run: (reader: PackageReader) => Promise<T>,
    options?: { allEntries?: boolean },
  ) {
    const { request, simplified, entryPoint } = structuredClone(release);
    return withFile(request, simplified, (db) =>
      run(
        packageReader(db, request.id, {
          minimumRelease,
          entryPoint: options?.allEntries ? undefined : entryPoint,
        }),
      ),
    );
  }

  return { find, import: importRelease, read };
}
