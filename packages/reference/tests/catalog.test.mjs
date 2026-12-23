import assert from "node:assert/strict";
import test from "node:test";
import { createReferenceCatalog, validateReferenceHref } from "@graindoc/reference/catalog";

const home = { name: "@example/core", version: "1.2.3", entry: ".", path: "Client" };
const site = createReferenceCatalog({ catalog: [home], home });

test("resolve home and nested latest selections without a router", () => {
  assert.equal(site.homeReference, "/npm/@example/core?symbol=Client");
  const route = site.requireRelease("/npm/@example/core/latest?symbol=Client.send");
  assert.deepEqual(route.selected.path, ["Client", "send"]);
  assert.equal(route.latest, true);
});

test("reject unlisted packages, unsupported entries and invalid URLs", () => {
  for (const href of [
    "/npm/other/1.2.3",
    "/npm/@example/core/1.2.3?entry=.%2Fprivate",
    "/npm/@example/core/latest?condition=node",
  ]) {
    assert.throws(() => site.requireRelease(href), /Unknown release/);
  }
  assert.throws(() => validateReferenceHref({}));
  assert.throws(() => validateReferenceHref("x".repeat(8193)));
});
