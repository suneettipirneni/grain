import { once } from "./once.js";
import type { PackageMetadata } from "@graindoc/aql";
import { createPackageView, type PackageView } from "@graindoc/crawler";
import { createDatabase, type Database } from "@graindoc/crawler/aql";
import type { EntryPoint, PackageId } from "@graindoc/model";
import { npmAddress, validEntry } from "./address.js";
import { extractNpm, type Snapshot } from "./compiler.js";
import { resolveNpmRelease } from "./registry.js";

export interface NpmPackage {
  name: string;
  version?: string;
  alias?: string;
  entryPoint?: EntryPoint;
}

export interface NpmMetadata extends PackageMetadata {
  declarations?: Pick<PackageId, "name" | "version">;
  simplified?: boolean;
  message?: string;
}

export function catalog(packages: readonly NpmPackage[]) {
  const entries = new Map<
    string,
    { name: string; resolve: () => Promise<PackageId>; read: () => Promise<Snapshot> }
  >();
  for (const { name, version = "latest", alias = name + "@" + version, entryPoint } of packages) {
    const id = npmAddress(name, version);
    if (!id || (entryPoint && !validEntry(entryPoint.path)))
      throw Error("Invalid npm package or entry point.");
    if (!alias || entries.has(alias)) throw Error("Expected a unique npm alias: " + alias);
    const resolve = once(() => resolveNpmRelease(id));
    const read = once(async () => extractNpm(await resolve(), entryPoint));
    entries.set(alias, { name, resolve, read });
  }
  return entries;
}

/** AQL resolves only matching package names and opens archives on demand. */
export function createNpmDatabase(packages: readonly NpmPackage[]): Database {
  const entries = catalog(packages);
  const views = new Map<string, PackageView & { metadata: NpmMetadata }>();
  return createDatabase({
    ecosystem: "npm",
    language: "typescript",
    packages: [...entries.values()].map((item) => item.name),
    async releases(name) {
      const matches = [...entries].filter(([, item]) => item.name === name);
      return Promise.all(matches.map(async ([alias, item]) => ({ ...(await item.resolve()), alias })));
    },
    async load({ alias }) {
      const { pkg, metadata } = await entries.get(alias)!.read();
      let view = views.get(alias);
      if (!view) {
        const rows = new Map(pkg.symbols.map(row => [row.id, row]));
        view = { ...createPackageView(pkg, id => rows.get(id)), metadata };
        views.set(alias, view);
      }
      return view;
    },
  });
}
