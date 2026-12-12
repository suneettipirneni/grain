import { createFragmentCrawler } from "@graindocs/crawler";
import { packageCoordinate } from "@graindocs/model";
import { modelReader, packageView } from "./package.mjs";
import { createReferenceResolver } from "./references.mjs";
import { readState } from "./state.mjs";

const coordinate = id => typeof id === "string" ? id : packageCoordinate(id);

export function createClient(fetchArtifact, { initialState, collect = false } = {}) {
  let snapshot = createSnapshot(fetchArtifact, readState(initialState), collect);

  const client = {
    packages: () => snapshot.packages(),
    prefetch: (pkg, path) => snapshot.prefetch(coordinate(pkg), path),
    openPackage: id => snapshot.openPackage(coordinate(id)),
    openRoute: (id, path) => snapshot.openRoute(coordinate(id), path),
    openOverview: id => snapshot.openOverview(coordinate(id)),
    symbol: (pkg, id) => snapshot.symbol(coordinate(pkg), id),
    resolve: (origin, reference) => snapshot.resolve(coordinate(origin), reference),
    resolveSummaries: (origin, reference, options) => snapshot.resolveSummaries(coordinate(origin), reference, options),
    refresh() {
      snapshot = createSnapshot(fetchArtifact, new Map(), collect);
    },
  };
  if (collect) return { ...client, dehydrate: () => snapshot.dehydrate() };
  return client;
}

function createSnapshot(fetchArtifact, artifacts, collect) {
  const data = new Map();
  const packages = new Map();
  const routes = new Map();
  const declarations = new Map();
  const references = new Map();
  const summaries = new Map();

  async function read(path, allowMissing = false) {
    if (artifacts.has(path)) return artifacts.get(path);
    const response = await fetchArtifact(path);
    if (allowMissing && response.status === 404) return undefined;
    if (!response.ok) throw new Error(`Grain artifact ${path} returned HTTP ${response.status}`);
    const value = await response.json();
    if (collect) artifacts.set(path, value);
    return value;
  }

  const load = () => remember(data, "dataset", async () => {
    const manifest = artifacts.has("model.json") && !artifacts.has("manifest.json")
      ? undefined
      : await read("manifest.json", true);
    if (manifest === undefined) return modelReader(await read("model.json"));
    const crawler = createFragmentCrawler(manifest, read);
    return {
      ids: [...crawler.packages()].map(pkg => pkg.id),
      prefetch: crawler.prefetch,
      async openOverview(id) {
        const view = await crawler.openOverview(id);
        return view && { ...view, package: packageView(view.package) };
      },
      async openRoute(id, path) {
        const view = await crawler.openRoute(id, path);
        return view && { ...view, package: packageView(view.package) };
      },
      async open(id) {
        const pkg = await crawler.openPackage(id);
        return pkg && packageView(pkg);
      },
    };
  });

  const list = () => remember(data, "packages", async () => (await load()).ids);
  const open = id => remember(packages, id, async () => (await load()).open(id));
  const symbol = (id, target) => remember(declarations, JSON.stringify([id, target]), async () =>
    (await open(id))?.symbol(target));
  const openView = (id, path) => remember(routes, JSON.stringify([id, path]), async () => {
    const reader = await load();
    const method = path === undefined ? reader.openOverview : reader.openRoute;
    if (method && !packages.has(id)) {
      const view = await method(id, path);
      if (!view || view.scoped) return view;
    }
    const pkg = await open(id);
    return pkg && { package: pkg, scoped: false };
  });

  const find = createReferenceResolver(list, open);
  const resolveSummaries = (origin, reference, options) =>
    remember(summaries, JSON.stringify([origin, reference, options?.minimumRelease]), () => find(origin, reference, options));

  return {
    packages: list,
    async prefetch(id, path) {
      await (await load()).prefetch?.(id, path);
    },
    openPackage: open,
    openRoute: openView,
    openOverview: id => openView(id),
    symbol,
    resolveSummaries,
    resolve: (origin, reference) => remember(references, JSON.stringify([origin, reference]), async () => {
      const matches = await resolveSummaries(origin, reference);
      if (matches.length === 1) return symbol(coordinate(matches[0].package), matches[0].symbol.id);
    }),
    dehydrate: () => ({ version: 1, artifacts: Object.fromEntries(artifacts) }),
  };
}

function remember(cache, key, load) {
  if (!cache.has(key)) cache.set(key, load());
  return cache.get(key);
}
