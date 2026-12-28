import { packageView } from "@graindoc/client/helpers";
import { npmDependencies } from "@graindoc/npm/address";
import type { EntryPoint, PackageId } from "@graindoc/model";
import type { Details, Release } from "../../lib/types.ts";
import { store } from "./worker.ts";

type Loaded = { release: Release; details: Details };
export type PageData =
  | { status: "ready"; release: Release; details: Details }
  | { status: "failed"; message: string };
async function load(id: PackageId, point?: EntryPoint): Promise<PageData> {
  const data = await store.importRelease({ id, entryPoint: point });
  const view = packageView(data, { getDeclaration: key => store.getDeclaration(data.stored, key) });
  const metadata = data.pkg.metadata;
  const graph = { dependencies: npmDependencies(id, metadata?.dependencies ?? {}) };
  return { status: "ready", details: metadata?.details ?? {}, release: { view, id, graph } };
}

// Allow a host that already has the current release to serve hover cards
// and type expansion without starting a second compiler.
let active: { release: Release; page: Promise<PageData> } | undefined;
export function provideRelease(data: Loaded) {
  const current = { release: data.release, page: Promise.resolve<PageData>({ ...data, status: "ready" }) };
  active = current;
  return () => {
    if (active === current) active = undefined;
  };
}

// Share in-flight work across React retries, previews and route changes.
const cache = new Map<string, Promise<PageData>>();
export function npmPage(id: PackageId, point?: EntryPoint) {
  if (active) {
    const { id: loaded, view } = active.release;
    if (loaded.ecosystem === id.ecosystem && loaded.name === id.name && loaded.version === id.version &&
        (!point || view.entryPoints().some(p => p.path === point.path))) return active.page;
  }
  const key = JSON.stringify([id.name, id.version, point?.path ?? ".", point?.conditions ?? []]);
  let page = cache.get(key);
  if (!page) {
    page = load(id, point).catch((error): PageData => ({
      status: "failed",
      message: error instanceof Error ? error.message : "Could not open package.",
    }));
    if (cache.size >= 4) cache.delete(cache.keys().next().value!);
  }
  cache.delete(key);
  cache.set(key, page);
  return page;
}
export async function openRelease(id: PackageId, point?: EntryPoint) {
  const page = await npmPage(id, point);
  if (page.status === "failed") throw Error(page.message);
  return page.release;
}
