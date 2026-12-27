import { catalogPackage, catalogPath } from "@graindoc/client/catalog";
import { lookupDeclaration } from "./lookup.mjs";
import { navigationView } from "./hosted.mjs";

// One instance per renderer configuration. Only setup is shared across requests.
export function createApiRenderer(initialize) {
  let state = { status: "idle" };
  function load() {
    if (state.status === "loading" || state.status === "ready") return state.promise;
    const promise = Promise.resolve().then(initialize);
    state = { status: "loading", promise };
    // A rejected preload stays observable by its original callers. A new
    // load retries setup without poisoning other renderer instances.
    promise.then(
      () => { state = { status: "ready", promise }; },
      () => { state = { status: "failed" }; },
    );
    return promise;
  }
  return { load, preload() { void load(); } };
}

export function loadApiQuery(client, { package: id, symbol, renderer, declaration: selection, ...navigation }) {
  if (client.catalog && client.client) {
    id = catalogPackage(client.catalog, id);
    navigation.path = catalogPath(navigation.path);
    client = client.client;
  }
  let opened, declaration;
  if (selection) {
    if (!navigation.path || symbol !== undefined) {
      throw new TypeError("A declaration query requires a path and cannot specify a symbol ID.");
    }
    const { path, entryPoint, minimumRelease } = navigation;
    const result = lookupDeclaration(client, id, path, { entryPoint, minimumRelease, ...selection });
    opened = client.openPackage(id);
    declaration = { data: result.then(({ declaration }) => [declaration?.package, declaration?.symbol]) };
  } else {
    opened = client.openPackage(id);
    if (symbol !== undefined) declaration = { data: Promise.all([opened, client.symbol(id, symbol)]) };
  }
  const data = opened.then(pkg => ({ navigation: navigationView(pkg, navigation), symbol: declaration }));
  // A navigation preload may never be rendered. React still sees the original rejection if it is.
  declaration?.data.catch(() => {});
  data.catch(() => {});
  return { data, symbol: declaration, renderer: renderer?.load() };
}
