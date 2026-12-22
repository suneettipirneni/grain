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
