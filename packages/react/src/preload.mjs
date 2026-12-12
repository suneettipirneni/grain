import { navigationView } from "./hosted.mjs";

export function loadApiQuery(client, { package: id, symbol, ...navigation }) {
  const opened = client.openPackage(id);
  const declaration = symbol === undefined ? undefined : {
    data: Promise.all([opened, client.symbol(id, symbol)]),
  };
  const data = opened.then(pkg => ({ navigation: navigationView(pkg, navigation), symbol: declaration }));
  // A navigation preload may never be rendered. React still sees the original rejection if it is.
  declaration?.data.catch(() => {});
  data.catch(() => {});
  return { data };
}
