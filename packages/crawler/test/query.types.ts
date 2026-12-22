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
