import assert from "node:assert/strict";
import test from "node:test";
import { createReferenceCatalog } from "@graindoc/reference/catalog";
import {
  createTanStackStartAdapter,
  referenceHeaders,
  referenceSearch,
  validateReferenceHref,
} from "@graindoc/reference/tanstack-start";

const home = { name: "@example/core", version: "1.2.3", entry: ".", path: "Client" };
const site = createReferenceCatalog({ catalog: [home], home });
const context = (href) => ({ location: { href } });
const request = context("/npm/@example/core/latest?symbol=Client.send");
const result = {
  found: true,
  cache: "EDGE",
  request: "id",
  timings: {},
  wire: { key: "key", name: home.name },
};

test("home and explicit latest share release selection, preserving nested paths", async () => {
  const urls = [];
  const docs = createTanStackStartAdapter({
    site,
    compiler: "test",
    extract: async (href) => {
      urls.push(href);
      return result;
    },
  });
  const page = await docs.homeOptions.loader();
  assert.equal(page.source, "server");
  assert.equal(page.href, "/npm/@example/core?symbol=Client");
  const loaded = await docs.routeOptions.loader(request);
  assert.equal(loaded.data, result);
  const loaderData = { ...loaded, data: { ...result, description: "Send a message." } };
  assert.deepEqual(docs.routeOptions.head({ loaderData }).meta[1], {
    name: "description",
    content: "Send a message.",
  });
  assert.deepEqual(urls, [site.homeReference, request.location.href]);
  assert.deepEqual(site.requireRelease(loaded.href).selected.path, ["Client", "send"]);
  assert.equal(docs.routeOptions.headers({ loaderData: loaded })["X-Grain-Source"], "EDGE");
  assert.equal(
    docs.routeOptions.headers({ loaderData: { ...loaded, data: { ...result, found: false } } })[
      "X-Grain-Source"
    ],
    undefined,
  );
});

test("a slow response streams the original extraction exactly once", async () => {
  const gate = Promise.withResolvers();
  let calls = 0;
  const { routeOptions } = createTanStackStartAdapter({
    site,
    compiler: "test",
    streamAfterMs: 0,
    extract: () => {
      calls++;
      return gate.promise;
    },
  });
  const page = await routeOptions.loader(request);
  assert.equal(page.source, "stream");
  assert.equal(page.stream, gate.promise);
  assert.equal(routeOptions.headers({ loaderData: page })["X-Grain-Source"], "STREAM");
  gate.resolve(result);
  assert.equal(await page.stream, result);
  assert.equal(calls, 1);
});

test("unlisted packages and entries stay client-side and cannot invoke the server loader", async () => {
  const { routeOptions } = createTanStackStartAdapter({
    site,
    compiler: "test",
    extract: () => assert.fail("unexpected server call"),
  });
  for (const href of [
    "/npm/other/1.2.3",
    "/npm/@example/core/1.2.3?entry=.%2Fprivate",
    "/npm/@example/core/latest?condition=node",
  ]) {
    assert.throws(() => site.requireRelease(href), /Unknown release/);
    assert.equal((await routeOptions.loader(context(href))).source, "client");
  }
  assert.throws(() => validateReferenceHref({}));
  assert.throws(() => validateReferenceHref("x".repeat(8193)));
});

test("route search round-trips ordered symbol and condition keys", () => {
  const search = "?symbol=Client&symbol=send&condition=node&condition=types&kind=method";
  assert.equal(referenceSearch.stringifySearch(referenceSearch.parseSearch(search)), search);
});

test("route headers opt in only completed, durable selections", async () => {
  const headers = referenceHeaders({ latest: "public, s-maxage=300", pinned: "public, s-maxage=86400" });
  const control = (loaderData) => headers({ loaderData })["Cache-Control"];
  const docs = createTanStackStartAdapter({
    site,
    compiler: "test",
    streamAfterMs: false,
    extract: async () => result,
  });
  const page = await docs.routeOptions.loader(request);
  assert.equal(docs.routeOptions.headers({ loaderData: page })["Cache-Control"], "private, no-store");
  assert.equal(control(page), "public, s-maxage=86400");
  assert.equal(control({ ...page, data: { ...result, wire: { latest: true } } }), "public, s-maxage=300");
  for (const data of [
    { found: false },
    { cache: "BYPASS" },
    { wire: { fallback: "bytes" } },
    { wire: { publishing: true } },
  ])
    assert.equal(control({ ...page, data: { ...result, ...data } }), "private, no-store");
  for (const source of ["stream", "client", "local", "dependency"])
    assert.equal(control({ source }), "private, no-store");
});
