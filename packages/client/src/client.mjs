import { packageCoordinate } from "@graindoc/model";
import { modelReader } from "./package.mjs";

const coordinate = id => typeof id === "string" ? id : packageCoordinate(id);

export function createClient(fetchArtifact, { initialState, collect = false } = {}) {
  let snapshot = createSnapshot(fetchArtifact, readState(initialState), collect);

  const subscribers = new Set();
  let revision = 0;
  const client = {
    packages: () => snapshot.packages(),
    openPackage: id => snapshot.openPackage(coordinate(id)),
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
      snapshot = createSnapshot(fetchArtifact, {}, collect);
      revision++;
      for (const listener of subscribers) listener();
    },
  };
  if (collect) return { ...client, dehydrate: () => snapshot.dehydrate() };
  return client;
}

function readState(state) {
  if (state === undefined) return {};
  const artifacts = state?.artifacts;
  if (state?.version !== 1 || !artifacts || typeof artifacts !== "object" || Array.isArray(artifacts)) {
    throw new TypeError("Invalid Grain client state");
  }
  if (Object.keys(artifacts).some(path => path !== "model.json")) {
    throw new TypeError("Invalid Grain artifact path in client state");
  }
  return { ...artifacts };
}

function createSnapshot(fetchArtifact, artifacts, collect) {
  async function load() {
    if (Object.hasOwn(artifacts, "model.json")) return modelReader(artifacts["model.json"]);
    const response = await fetchArtifact("model.json");
    if (!response.ok) throw new Error("Grain artifact model.json returned HTTP " + response.status);
    const model = await response.json();
    const reader = modelReader(model);
    if (collect) artifacts["model.json"] = model;
    return reader;
  }

  // One model promise per snapshot. A refresh replaces the whole closure, so
  // even a late response can only populate its original snapshot.
  let model;
  const reads = new Map();
  function read(key, select) {
    const name = JSON.stringify(key);
    if (!reads.has(name)) {
      model ??= load();
      reads.set(name, model.then(select));
    }
    return reads.get(name);
  }

  function lookupDeclaration(id, path, { entryPoint, minimumRelease, kind, overload } = {}) {
    if (overload !== undefined && !Number.isSafeInteger(overload)) {
      throw new TypeError("Expected an integer overload number");
    }
    const point = entryPoint && { path: entryPoint.path, conditions: entryPoint.conditions?.slice() };
    const ref = { path: path.slice(), entry_point: point, kind, overload };
    return read(["lookup", id, ref, minimumRelease], async reader => {
      const origin = reader.open(id);
      if (!origin) return { status: "missing-package" };
      const matches = reader.find(id, { ...ref, package: origin.meta.id }, minimumRelease);
      if (!matches.length) return { status: "missing-export" };
      if (matches.length > 1) return { status: "ambiguous", matches };
      const [match] = matches;
      const pkg = reader.open(coordinate(match.package));
      const symbol = await pkg.symbol(match.symbol.id);
      return { status: "found", declaration: { package: pkg, symbol } };
    });
  }

  return {
    packages: () => read(["packages"], reader => reader.ids),
    openPackage: id => read(["package", id], reader => reader.open(id)),
    symbol: (id, target) => read(["symbol", id, target], reader => reader.open(id)?.symbol(target)),
    lookupDeclaration,
    openDeclaration(id, path, options) {
      const lookup = lookupDeclaration(id, path, options);
      if (!reads.has(lookup)) reads.set(lookup, lookup.then(result => result.declaration));
      return reads.get(lookup);
    },
    resolveSummaries: (origin, ref, { minimumRelease } = {}) =>
      read(["summaries", origin, ref, minimumRelease], reader => reader.find(origin, ref, minimumRelease)),
    resolve: (origin, ref) => read(["resolve", origin, ref], reader => {
      const matches = reader.find(origin, ref);
      if (matches.length === 1) return reader.open(coordinate(matches[0].package)).symbol(matches[0].symbol.id);
    }),
    dehydrate: () => ({ version: 1, artifacts: { ...artifacts } }),
  };
}
