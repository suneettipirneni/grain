import { packageReader, packageView } from "@graindoc/client/helpers";
import type { hostedReader } from "@graindoc/client/hosted";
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

const nav = db.package("demo@1.0.0", { allEntries: true });
const [exported] = await db.all(
  nav.exports.where({ minimumRelease: "internal" }).select({ release: true, symbolId: true }),
);
const level: import("@graindoc/model").Release = exported.release;
const [item] = await db.all(
  nav.declarations.where({ parent: "x", limit: 2, minimumRelease: "beta" }).select(),
);
const complete: import("@graindoc/model").Symbol = item;
const [slot] = await db.all(nav.declarations.where({ ids: ["x"] }).select());
// @ts-expect-error full ID requests still preserve missing slots
slot.signature;
const [summary] = await db.all(nav.declarations.select({ symbolId: true }));
const primary: string = summary.symbolId;
// @ts-expect-error limits cannot truncate ordered slots
nav.declarations.where({ ids: ["x"], limit: 1 });
// @ts-expect-error visibility and release levels are separate
nav.exports.where({ minimumRelease: "private" });

const traversal = packageReader(db, "demo@1.0.0", { minimumRelease: "internal" });
const [brief] = await traversal.getChildren("owner", { select: { signature: { text: true } }, limit: 48 });
const spellingOnly: string = brief.signature.text;
// @ts-expect-error projected traversal cannot silently read unselected fields
brief.id;
const [entry] = await traversal.getDeclarations(["id"], { select: { id: true } });
const maybeId: string | undefined = entry?.id;
// @ts-expect-error ID slots may be null
entry.id;
// @ts-expect-error invalid projection
traversal.getChildren("owner", { select: { signature: { texxt: true } } });
packageReader(endpoint, "demo@1.0.0").getPackage();

const [fullChild] = await traversal.getChildren(["owner"], { select: true, limit: 1 });
const typedChild: import("@graindoc/model").Symbol = fullChild;
const [fullSlot] = await traversal.getDeclarations(["id"], { select: true });
const typedSlot: import("@graindoc/model").Symbol | null = fullSlot;

async function articleLoader() {
  const article = await traversal.getArticle({ path: ["Widget"], overload: 2 });
  if (article?.status === "found") {
    const signature: string = article.declaration.signature.text;
    const members: string[] = article.members.map(member => member.documentation.summary);
    const previews = await traversal.getPreviews(article.members.map(member => member.id));
    const index = await traversal.getPackageIndex();
    const choice = index && packageView(index, { article }).find("Widget");
    return { signature, members, previews, choice };
  }
  return article?.choices;
}
