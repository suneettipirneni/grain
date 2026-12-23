import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

test("the standalone AQL language builds plans without importing an engine", async () => {
  const hooks = registerHooks({
    resolve(specifier, context, resolve) {
      assert.equal(specifier, "@graindoc/aql");
      return resolve(specifier, context);
    },
  });
  const aql = await import("@graindoc/aql").finally(() => hooks.deregister());
  const { Method, Package, select, eq, on } = aql;
  assert.equal("connect" in aql, false);
  const methods = (alias) =>
    select({ name: Method.name }).from(
      select(Method).from(select(Package).where(eq(Package.alias, alias))),
    );
  const current = methods("current");
  const joined = current.leftJoin(methods("previous"), on(Method.path), on(Method.overload)).limit(5);
  assert.equal("run" in joined, false);
  const plan = structuredClone(joined.plan);
  assert.equal(plan.outer, true);
  assert.equal(plan.count, 5);
  assert.equal(plan.left.scope.filters[0].value, "current");
  assert.equal(plan.right.scope.filters[0].value, "previous");
  assert.deepEqual(
    plan.left.joinKeys.map(({ key }) => key),
    ["path", "overload"],
  );
  assert.equal(current.plan.joinKeys, undefined);
});

test("the three tables compose through typed foreign keys", async () => {
  const { Symbol, Declaration, Export, select, eq, on } = await import("@graindoc/aql");
  const bindings = select(Symbol).where(eq(Symbol.path, ["Client", "login"]));
  const docs = select({ docs: Declaration.documentation }).from(Declaration);
  const joined = bindings.innerJoin(docs, on(Symbol.id, Declaration.symbolId));
  assert.equal(structuredClone(joined.plan).right.table, "declarations");
  assert.throws(() => select(Export).where(eq(Declaration.id, "x")), /selected table/);
  assert.throws(() => select({ id: Symbol.id }).from(Declaration), /selected table/);
});

test("membership lists and explicit navigation projections are cloneable", async () => {
  const { select, Declaration, Package, inArray, eq } = await import("@graindoc/aql");
  const ids = ["a", "b"];
  const query = select(Declaration).where(inArray(Declaration.id, ids));
  ids.pop();
  assert.deepEqual(structuredClone(query.plan).filters[0].value, ["a", "b"]);
  assert.throws(() => eq(Package.navigation, "anything"));
  assert.throws(() => inArray(Declaration.path, ["bad"]));
  assert.equal(
    select(Package).plan.projection.some(([, c]) => c.key === "navigation"),
    false,
  );
});
