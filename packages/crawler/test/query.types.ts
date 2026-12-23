import { packages } from "@graindoc/crawler/aql";
import { openSQLite } from "@graindoc/crawler/aql/sqlite";
import { Package, Module, Method, Namespace } from "@graindoc/crawler/aql";
import { connect, select, symbols as s, Kind, Visibility, eq, membersOf, asc } from "@graindoc/crawler/aql";

const db = connect();
const methods = select({ label: s.name, signature: s.signature })
  .from(membersOf("Client"))
  .where(eq(s.kind, Kind.Method), eq(s.visibility, Visibility.Public))
  .orderBy(asc(s.name));

const row = await db.get(methods);
const signature: string | undefined = row?.signature.text;
const label: string | undefined = row?.label;
// @ts-expect-error result columns use the projected aliases
row?.name;
// @ts-expect-error wrong enum
eq(s.visibility, Kind.Class);
// @ts-expect-error names alone are not column references
eq("kind", Kind.Method);
// @ts-expect-error use a concrete kind
eq(s.kind, "methdo");
// @ts-expect-error only scalar index columns support comparisons
eq(s.signature, "method");
// @ts-expect-error overload numbers are numeric
eq(s.overload, "1");
// @ts-expect-error projection cannot be empty
select({});
// @ts-expect-error execution belongs to the connection
methods.run(db);

const versions = packages.where(eq(packages.name, "discord.js"));
db.attach(openSQLite("sdk.db"));
const pkg = await db.get(versions);
const version: string | undefined = pkg?.version;
const members = select({ pkg: packages.name, signature: s.signature }).from(versions.membersOf("Client"));
const result = await db.get(members);
const excerpt: string | undefined = result?.signature.text;
// @ts-expect-error packages have no symbol fields
select({ name: s.name }).from(packages);
// @ts-expect-error apply symbol predicates after selecting a symbol collection
packages.where(eq(s.name, "Client"));
// @ts-expect-error package names are strings
eq(packages.name, 5);

const selected = select(Package).where(eq(Package.name, "discord.js"));
const packageRows: Package[] = await db.all(selected);
const modules: Module[] = await db.all(select(Module).from(selected));
const moduleKind: Kind.Module = modules[0].kind;
const ownerVersion: string = modules[0].package.version;
const method: Method | undefined = await db.get(select(Method).from(selected.membersOf("Client")));
const namespaces: Namespace[] = await db.all(select(Namespace).where(eq(Namespace.name, "API")));
// @ts-expect-error a module is not a method
const wrong: Method = modules[0];
// @ts-expect-error package selection uses package fields
select(Package).where(eq(Module.name, "Client"));
// @ts-expect-error module selection uses declaration fields
select(Module).where(eq(Package.version, "1"));
// @ts-expect-error a query result is not a source collection
select(Method).from(select(Module));

const attached: Package[] = await db.all(select(packages));
const scoped = select(versions.symbols);
const memberRows = await db.all(select(versions.membersOf("Client")));
const declared: string = memberRows[0].signature.text;
const selectedName: string | undefined = (await db.get(select(scoped)))?.package.name;
const subset = select({ label: Module.name }).from(Module);
const onlyLabel: string | undefined = (await db.get(select(subset)))?.label;
const names = select({ name: s.name }).from(select(Method).limit(1));
const name: string | undefined = (await db.get(names))?.name;
const direct: string | undefined = (await db.get(select(s)))?.kind;
const mainMember: string | undefined = (await db.get(select(membersOf("Client"))))?.name;
const pkgName: string | undefined = (await db.get(select({ name: Package.name }).from(Package)))?.name;
// @ts-expect-error an existing projection retains only selected fields
(await db.get(select(subset)))?.documentation;
// @ts-expect-error repeated selection preserves package filter types
select(versions).where(eq(s.name, "Client"));

const byType: Module[] = await db.all(select().from(Module).orderBy(asc(Module.name)));
const byScope: Package[] = await db.all(select().from(Package).where(eq(Package.name, "sdk")));
const byCollection = await db.get(select().from(versions.symbols));
const signatureText: string | undefined = byCollection?.signature.text;
const projectedName: string | undefined = (await db.get(select().from(subset)))?.label;
// @ts-expect-error projections require select(fields) rather than from(fields)
select().from({ name: s.name });
const fullProjection = select({ ...s }).from(s);
const fullName: string | undefined = (await db.get(fullProjection))?.name;

const metadata = select({ category: Module.kind, parentId: Module.parent }).from(Module);
const entry = (await db.all(metadata))[0];
const narrowedKind: Kind.Module = entry.category;
const optionalParent: string | undefined = entry.parentId;
// @ts-expect-error parent is optional in the model
const requiredParent: string = entry.parentId;
// @ts-expect-error identifiers must come from the schema
eq({ key: "name" }, "login");
// @ts-expect-error .from binds a declaration query to a single collection
select(Method).from(versions).from(versions);
// @ts-expect-error a symbol column cannot be selected from the package table
select({ name: Module.name }).from(Package);
// @ts-expect-error the projection only exposes aliases
entry.kind;

db.attach(openSQLite("sdk.db", { engine: "js" }), "comparison");
// @ts-expect-error unknown execution engine
openSQLite("sdk.db", { engine: "wasm" });

import { on, Class } from "@graindoc/crawler/aql";
const compared = methods.leftJoin(methods, on(s.path), on(s.overload));
const pair = (await db.all(compared))[0];
const before: string | undefined = pair.right?.label;
const after: string = pair.left.label;
// @ts-expect-error the previous method can be absent
pair.right.label;
// @ts-expect-error keys are not implicitly projected
pair.left.path;
const owners = select(Method).innerJoin(select(Class), on(Method.parent, Class.id));
const ownerKind: Kind.Class = (await db.all(owners.limit(2)))[0].right.kind;
// @ts-expect-error join keys must be comparable
on(s.name, s.overload);
// @ts-expect-error a signature needs a declaration read
on(s.signature);
// @ts-expect-error joins require a key
methods.leftJoin(methods);
// @ts-expect-error packages have no paths
select(Package).innerJoin(methods, on(s.path));

import { select as standalone, type RowOf, type Plan } from "@graindoc/aql";
const language = standalone(Method).leftJoin(standalone(Class), on(Method.parent, Class.id));
const portable: Plan = language.plan;
const rowsFromLanguage: RowOf<typeof language>[] = await db.all(language);
const portableLabel: string = rowsFromLanguage[0].left.name;

import { Symbol as Binding, Declaration, Export } from "@graindoc/aql";
const namesById = select({ name: Binding.name }).from(Binding);
const docsById = select({ docs: Declaration.documentation }).from(Declaration);
const aliases = select(Export).where(eq(Export.path, ["Client", "login"]));
const bound = await db.get(namesById.innerJoin(docsById, on(Binding.id, Declaration.symbolId)));
const summaryText: string | undefined = bound?.right.docs.summary;
const ownersOfAliases = aliases.innerJoin(select(Binding), on(Export.symbolId, Binding.id));
const scopedDeclarations = select(Declaration).from(select(Package).where(eq(Package.name, "sdk")));
const fields = select({ id: Declaration.id }).from(scopedDeclarations);
// @ts-expect-error declarations are not export rows
select({ docs: Declaration.documentation }).from(Export);
// @ts-expect-error paths use segments
eq(Export.path, "Client.login");
// @ts-expect-error use the source table's foreign key
select(Declaration).where(eq(Export.symbolId, "id"));

import { inArray, Declaration as D } from "@graindoc/crawler/aql";
const byIds = select(D).where(inArray(D.id, ["a", "b"]));
const nav = await db.get(select({ index: Package.metadata }).from(Package));
const packageEntry: string | undefined = nav?.index?.entry;
// @ts-expect-error metadata can only be projected
eq(Package.metadata, "x");
// @ts-expect-error numeric columns are not text
inArray(D.overload, ["1"]);
