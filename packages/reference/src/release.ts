import DataLoader from "dataloader";
import { querySymbol } from "./query";
import { parseSymbolChunk } from "@graindoc/model";
import { createPackageView } from "@graindoc/crawler";
import type { PackageId } from "@graindoc/model";
import { address, exactVersion } from "../../../apps/registry-docs/lib/address";
import type { Details, Release, Selection } from "../../../apps/registry-docs/lib/types";
import { packageIndex } from "./package-index";
import { resolveDeclaration } from "../../../apps/registry-docs/lib/declarations";
import { inflate, openPack, type Pack } from "./pack";

export type Snapshot = {
  version?: string;
  name: string;
  key: string;
  latest?: boolean;
  publishing?: boolean;
  fallback?: string;
};
export type Reference = { release: Release; details: Details; latestUntil?: number };

export async function prepareIndex(input: unknown) {
  const { meta, info } = packageIndex(
    input instanceof ArrayBuffer ? await inflate(new Uint8Array(input)) : input,
  );
  const { id } = meta;
  const view = createPackageView(meta, () => {
    throw Error("Missing package block loader");
  });
  const dependencies = Object.entries(info.dependencies).flatMap(([alias, range]) => {
    const to = address(alias, exactVersion(range) ? range : "latest");
    return to ? [{ from: id, alias, to }] : [];
  });
  return { release: { id, view, graph: { dependencies } }, details: info.details };
}

// Only immutable navigation metadata can be reused across requests. Keep
// decoded chunks and React thenables private to the current render.
export type Decorate = (id: PackageId, row: import("@graindoc/model").Symbol) => void;
export function bindBlocks(
  index: Reference,
  load: (i: number) => Promise<unknown>,
  decorate?: Decorate,
): Reference {
  const { id, view: base } = index.release;
  const chunks = new Map<number, Promise<Map<string, import("@graindoc/model").Symbol>>>();
  async function decodeBlock(i: number) {
    const rows = parseSymbolChunk(await load(i));
    if (decorate) for (const row of rows) decorate(id, row);
    return new Map(rows.map((row) => [row.id, row]));
  }
  const read: typeof base.symbol = async (key) => {
    const summary = base.summary(key);
    if (!summary) return;
    const i = summary.chunk;
    let block = chunks.get(i);
    if (!block) {
      block = decodeBlock(i);
      chunks.set(i, block);
      block.catch(() => chunks.delete(i));
    }
    const row = (await block).get(key);
    if (!row) throw Error("Missing declaration in package block");
    return row;
  };
  return stableReference(index, read);
}
/** Attach an exact-ID batch reader. The optional first row comes from the route lookup. */
export function bindDeclarations(
  index: Reference,
  read: (ids: string[]) => Promise<string[]>,
  { initial, decorate }: { initial?: string; decorate?: Decorate } = {},
): Reference {
  const loader = new DataLoader<string, import("@graindoc/model").Symbol>(
    async (ids) => {
      const bodies = await read([...ids]);
      const rows = parseSymbolChunk(bodies.map((body) => JSON.parse(body)));
      const byId = new Map(rows.map((row) => [row.id, row]));
      return ids.map((id) => {
        const row = byId.get(id);
        if (!row) return Error("Unknown declaration");
        decorate?.(index.release.id, row);
        return row;
      });
    },
    { maxBatchSize: 256, cache: false, batchScheduleFn: (run) => queueMicrotask(run) },
  );
  if (!initial) return stableReference(index, (id) => loader.load(id));
  const [row] = parseSymbolChunk([JSON.parse(initial)]);
  decorate?.(index.release.id, row);
  const first = Object.assign(Promise.resolve(row), { status: "fulfilled", value: row });
  return stableReference(index, (id) => (row.id === id ? first : loader.load(id)));
}

export function stableReference(index: Reference, read: Reference["release"]["view"]["symbol"]) {
  const view = { ...index.release.view };
  // React.use needs the same thenable on retries. Mark loader results as
  // fulfilled before starting a view transition so they never suspend again.

  const pending = new Map<string, ReturnType<typeof read>>();
  view.symbol = (key) => {
    const existing = pending.get(key);
    if (existing) return existing;
    const result = read(key);
    pending.set(key, result);
    result.then(
      (value) => {
        Object.assign(result, { status: "fulfilled", value });
      },
      () => pending.delete(key),
    );
    return result;
  };
  return { ...index, release: { ...index.release, view } };
}

// Keep the server's open crawler request-local. Only the immutable pack
// locator crosses the SSR boundary. The browser preloads that pack in parallel.
const opened = new WeakMap<Snapshot, Promise<Reference>>();

export async function snapshot(ref: Reference, selected: Selection, key: string) {
  return (await openSelection(ref, selected, key)).data;
}

export async function openSelection(ref: Reference, selected: Selection, key: string) {
  const reference = Promise.resolve(ref);
  const { release } = ref;
  const { summary } = resolveDeclaration(release.view, selected);
  if (summary) await querySymbol(release.view, summary.id);
  const wire: Snapshot = { name: release.id.name, version: release.id.version, key };
  opened.set(wire, reference);
  return {
    view: release.view,
    symbolId: summary?.id,
    data: { wire, found: !selected.path.length || !!summary },
  };
}

export function hydrateReference(
  wire: Snapshot,
  download: (name: string, key: string, publishing?: boolean) => Promise<Pack>,
  decorate?: Decorate,
) {
  let pending = opened.get(wire);
  if (!pending) {
    const pack = wire.fallback
      ? Promise.resolve(openPack(decode(wire.fallback)))
      : download(wire.name, wire.key, wire.publishing);
    pending = pack.then(async (p) => {
      const ref = bindBlocks(
        await prepareIndex(await inflate(p.index)),
        (i) => inflate(p.block(i)),
        decorate,
      );
      if (wire.latest) ref.latestUntil = Date.now() + 300_000;
      return ref;
    });
    opened.set(wire, pending);
  }
  return pending;
}

export function encode(bytes: Uint8Array) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
function decode(encoded: string) {
  const text = atob(encoded);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}
