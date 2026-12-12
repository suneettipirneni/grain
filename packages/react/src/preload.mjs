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

export function loadApiQuery(client, { package: id, symbol, renderer, ...navigation }) {
  const opened = client.openPackage(id);
  const declaration = symbol === undefined ? undefined : {
    data: Promise.all([opened, client.symbol(id, symbol)]),
  };
  const data = opened.then(pkg => ({ navigation: navigationView(pkg, navigation), symbol: declaration }));
  // A navigation preload may never be rendered. React still sees the original rejection if it is.
  declaration?.data.catch(() => {});
  data.catch(() => {});
  return { data, symbol: declaration, renderer: renderer?.load() };
}
