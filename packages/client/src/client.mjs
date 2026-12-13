import { createFragmentCrawler } from "@graindocs/crawler";
import { packageCoordinate } from "@graindocs/model";
import { modelReader, packageView } from "./package.mjs";
import { createReferenceResolver } from "./references.mjs";
import { readState } from "./state.mjs";

const coordinate = id => typeof id === "string" ? id : packageCoordinate(id);

export function createClient(fetchArtifact, { initialState, collect = false } = {}) {
  let snapshot = createSnapshot(fetchArtifact, readState(initialState), collect);

  const subscribers = new Set();
  let revision = 0;
  const client = {
    packages: () => snapshot.packages(),
    prefetch: (pkg, path) => snapshot.prefetch(coordinate(pkg), path),
    openPackage: id => snapshot.openPackage(coordinate(id)),
    openRoute: (id, path) => snapshot.openRoute(coordinate(id), path),
    openOverview: id => snapshot.openOverview(coordinate(id)),
    lookupDeclaration: (id, path, options) => snapshot.lookupDeclaration(coordinate(id), path, options),
    openDeclaration: (id, path, options) => snapshot.openDeclaration(coordinate(id), path, options),
    symbol: (pkg, id) => snapshot.symbol(coordinate(pkg), id),
    resolve: (origin, reference) => snapshot.resolve(coordinate(origin), reference),
    resolveSummaries: (origin, reference, options) => snapshot.resolveSummaries(coordinate(origin), reference, options),
    getRevision: () => revision,
    subscribe(listener) {
      subscribers.add(listener);
      return () => { subscribers.delete(listener); };
    },
    refresh() {
      snapshot = createSnapshot(fetchArtifact, new Map(), collect);
      revision++;
      for (const listener of subscribers) listener();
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
  const lookups = new Map();
  const exportsByPath = new Map();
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
    path = path?.slice();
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

  // Cache the whole lookup, including missing and ambiguous results. React can
  // retry a suspended render with freshly allocated paths and options.
  function lookupDeclaration(id, path, { entryPoint, minimumRelease, kind, overload } = {}) {
    if (overload !== undefined && !Number.isSafeInteger(overload)) {
      throw new TypeError("Expected an integer overload number");
    }
    const key = JSON.stringify([id, path, entryPoint?.path, entryPoint?.conditions, minimumRelease, kind, overload]);
    return remember(lookups, key, async () => {
      path = path.slice();
      if (entryPoint) entryPoint = { ...entryPoint, conditions: entryPoint.conditions?.slice() };
      const view = await openView(id, path);
      if (!view) return { status: "missing-package" };
      // Use the scoped index for the first lookup. The normal reference
      // resolver follows re-exports and deduplicates aliases by owner and ID.
      const matches = await find(id, { path, entry_point: entryPoint, kind, overload }, { minimumRelease }, view.package);
      if (!matches.length) return { status: "missing-export" };
      if (matches.length > 1) return { status: "ambiguous", matches };
      const [match] = matches;
      const owner = coordinate(match.package);
      const pkg = owner === id && view.package.summary(match.symbol.id)
        ? view.package
        : await open(owner);
      const declaration = await pkg.symbol(match.symbol.id);
      if (!declaration) return { status: "missing-export" };
      return { status: "found", declaration: { package: pkg, symbol: declaration } };
    });
  }

  return {
    packages: list,
    lookupDeclaration,
    openDeclaration(id, path, options) {
      const lookup = lookupDeclaration(id, path, options);
      return remember(exportsByPath, lookup, () => lookup.then(result => result.declaration));
    },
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
