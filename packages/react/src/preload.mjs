import { catalogPackage, catalogPath } from "@graindocs/client/catalog";
import { lookupDeclaration } from "./lookup.mjs";
import { navigationView } from "./hosted.mjs";

// One instance per renderer configuration. Only setup is shared across requests.
export function createApiRenderer(initialize) {
  let pending;
  function load() {
    if (!pending) {
      pending = Promise.resolve().then(initialize);
      // An abandoned preload should neither leak a rejection nor poison retries.
      pending.catch(() => { pending = undefined; });
    }
    return pending;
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
    opened = client.openRoute(id, path).then(route => route?.package);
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
