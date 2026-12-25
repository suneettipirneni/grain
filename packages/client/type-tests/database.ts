import { sqlite } from "@graindoc/client/sqlite";
import { createSession } from "@graindoc/client/session";
import { remote } from "@graindoc/client/remote";
import { sqlite as browser } from "@graindoc/client/browser";

const db = await sqlite(":memory:");
const selection = db.package("discord.js@14.28.1").exports.where({ path: ["Client", "login"] });
const query = selection.select({ declarations: { signature: { text: true, parameters: { name: true } } } });
const api = remote("https://test.example/", { login: query });
const [row] = await createSession(api).preload(query);
const text: string = row.declarations[0].signature.text;
const name: string | undefined = row.declarations[0].signature.parameters?.[0].name;
// @ts-expect-error Unselected
row.path;
// @ts-expect-error Unselected child
row.declarations[0].signature.parameters?.[0].type_text;
// @ts-expect-error Unknown field
selection.select({ declarations: { signature: { text: true, txet: true } } });
void browser;

const pkg = db.package("discord.js@14.28.1");
const [saved] = await db.all(pkg.select({ entries: true, metadata: true }));
const conditions: string[] = saved.entries[0].conditions;
const fields = {
  id: true,
  signature: { text: true, excerpt_references: true },
  source: { start: true },
} as const;
const preview = pkg.declarations.where({ ids: ["first", "missing"] }).select(fields);
const previews = await db.all(preview);
// @ts-expect-error missing declarations have null slots
previews[0].signature;
const target: string | undefined = previews[0]?.signature.excerpt_references?.[0].reference.target;
// @ts-expect-error only start was selected
previews[0]?.source?.end;
const [child] = await db.all(pkg.declarations.where({ parent: ["base"] }).select(fields));
const firstLine: number | undefined = child.source?.start[0];
const [route] = await db.all(
  pkg.exports.where({ ids: [child.id] }).select({ symbolId: true, conditions: true }),
);
const binding: string = route.symbolId;
// @ts-expect-error declaration filters require an ID set or a parent
pkg.declarations.where({});
// @ts-expect-error selection cannot mix slots and children
pkg.declarations.where({ ids: ["x"], parent: "y" });
// @ts-expect-error declaration fields are checked
pkg.declarations.where({ ids: [] }).select({ signature: { text: true, typo: true } });
// @ts-expect-error package fields do not include the full navigation blob
pkg.select({ entries: true, navigation: true });

const named = pkg.declarations.where({ name: "Client" }).select({
  id: true,
  name: true,
  signature: { text: true, references: true },
  children: { id: true, name: true, kind: true, children: { name: true } },
});
const [client] = await db.all(named);
const reference: string | undefined = client.signature.references?.[0].target;
const childName: string = client.children[0].children[0].name;
// @ts-expect-error owner fields do not leak into descendants
client.children[0].children[0].id;
// @ts-expect-error reference targets do not carry excerpt positions
client.signature.references?.[0].span;
// @ts-expect-error typo in a nested projection
pkg.declarations.where({ name: "Client" }).select({ children: { naem: true } });
// @ts-expect-error name and ID filters have different result cardinality
pkg.declarations.where({ name: "Client", ids: [] });
const aliased = pkg.exports.where({ path: ["Renamed"] }).select({
  declarations: { children: { signature: { excerpt_references: true } } },
});
const endpoint = remote("https://test.example/", { aliased });
const [alias] = await createSession(endpoint).preload(aliased);
const spelling: string | undefined =
  alias.declarations[0].children[0].signature.excerpt_references?.[0].spelling;
