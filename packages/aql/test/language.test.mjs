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
    select({ name: Method.name }).from(select(Method).from(select(Package).where(eq(Package.alias, alias))));
  const current = methods("current");
  const joined = current.leftJoin(methods("previous"), on(Method.path), on(Method.overload)).limit(5);
  assert.equal("run" in joined, false);
  const plan = structuredClone(joined.plan);
  assert.equal(plan.outer, true);
  assert.equal(plan.count, 5);
  assert.equal(plan.left.scope.filters[0].value, "current");
  assert.equal(plan.right.scope.filters[0].value, "previous");
  assert.deepEqual(plan.left.joinKeys.map(({ key }) => key), ["path", "overload"]);
  assert.equal(current.plan.joinKeys, undefined);
});

test("declarationAt composes with projections and scoped package queries", async () => {
  const { declarationAt, select, Package, Class, symbols } = await import("@graindoc/aql");
  const options = { entryPoint: { path: "./v10" }, overload: 2 };
  const { plan } = select({ id: symbols.id }).from(declarationAt(["Client", "login"], options));
  assert.deepEqual(plan.owner, { path: ["Client", "login"], options, self: true });
  const pkg = select(Package).limit(1);
  const scoped = select(Class).from(pkg.declarationAt("Client"));
  assert.equal(scoped.plan.owner.self, true);
  assert.equal(scoped.plan.scope, pkg.plan);
});
