import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { createGrainClient } from "@graindoc/client";

const root = "out";
const html = readdirSync(root, { recursive: true }).filter(
  (file) =>
    file.endsWith(".html") &&
    file !== "demo/index.html" &&
    !["404.html", "_not-found.html"].includes(file),
);
const read = (file) => readFileSync(join(root, file), "utf8");
const routes = new Map(
  html.map((file) => [
    file === "index.html" ? "/" : "/" + file.slice(0, -5),
    file,
  ]),
);

test("every guide and generated API page has a title, a search entry and valid local links", () => {
  const search = read("search.json");
  assert.equal(JSON.parse(search).type, "advanced");
  for (const file of readdirSync("content/docs").filter((name) =>
    name.endsWith(".mdx"),
  )) {
    assert.ok(
      routes.has(file === "index.mdx" ? "/" : "/" + file.slice(0, -4)),
      file,
    );
  }
  assert.ok(routes.has("/api"));
  const links = new Set();
  for (const [url, file] of routes) {
    const doc = read(file);
    assert.match(doc, /<title>[^<]+<\/title>/, url);
    assert.ok(search.includes(JSON.stringify(url)), url);
    for (const [, href] of doc.matchAll(
      /<a\b[^>]*?\shref="(\/[^"]*|#[^"]+)"/g,
    )) {
      const { pathname, hash } = new URL(href, "https://example.org" + url);
      const dest = routes.get(pathname);
      assert.ok(dest || existsSync(join(root, pathname)), url + " → " + href);
      if (hash && dest)
        assert.ok(
          (dest === file ? doc : read(dest)).includes(
            'id="' + decodeURIComponent(hash.slice(1)) + '"',
          ),
          url + " → " + href,
        );
      links.add(pathname);
    }
  }
  for (const url of routes.keys())
    assert.ok(links.has(url), "Unreachable page " + url);
});

test("the live reader loads each declaration from the exported fragments", async () => {
  const client = createGrainClient("https://example.org/sample", {
    fetch: async (url) => new Response(read(url.pathname)),
  });
  const catalog = await client.openPackage("npm:@example/catalog@1.0.0");
  assert.deepEqual(
    catalog.lookup(["findBook"]).map((entry) => entry.symbol.overload),
    [1, 2],
  );
  assert.equal(catalog.lookup(["Book", "title"])[0].symbol.name, "title");
  const python = await client.openPackage("pypi:catalog-tools@1.0.0");
  const fn = await python.symbol(
    python.lookup(["normalize_title"])[0].symbol.id,
  );
  assert.match(fn.signature.text, /def normalize_title/);
});

test("each lesson ships its stills, video, text alternative and reader link", () => {
  const guides = [...routes.values()]
    .filter((file) => !file.startsWith("api/"))
    .map(read)
    .join("\n");
  const assets = readdirSync("public/lessons");
  for (const name of assets) {
    assert.ok(guides.includes("/lessons/" + name), name);
    assert.ok(readFileSync(join(root, "lessons", name)).length > 1000, name);
  }
  for (const [file, video, path] of [
    ["quickstart", "lookup", "catalog/@example~catalog/findBook/1"],
    ["polyglot", "chain", "build-100/@shop~web/display"],
    ["releases", "compare", "build-100/shop-core/title_length"],
  ]) {
    const guide = read(file + ".html");
    assert.ok(guide.includes("/lessons/" + video + ".webm"));
    assert.match(guide, /Read the walkthrough/);
    assert.ok(guide.includes("/demo/index.html#/docs/" + path));
  }
});

test("each demo snapshot resolves the Rust link to its own catalog", async () => {
  for (const [revision, version] of [
    ["build-100", "1.0.0"],
    ["build-110", "1.1.0"],
  ]) {
    const client = createGrainClient("https://example.org/demo/" + revision, {
      fetch: async (url) => new Response(read(url.pathname)),
    });
    const rust = await client.openPackage("cargo:shop-core@1.0.0");
    const length = await rust.symbol(
      rust.lookup(["title_length"])[0].symbol.id,
    );
    const book = await client.resolve(
      rust.meta.id,
      length.documentation.links[0].reference,
    );
    assert.equal(book?.id, "npm:@shop/catalog@" + version + "#Book:interface");
  }
});

test("pre-release package and symbol URLs redirect to published API pages", () => {
  const redirects = JSON.parse(read("vercel.json")).redirects;
  // The old digest encodes the 0.5.1 symbol ID even after a CLI bump.
  const old = "/api/npm-graindocs-cli-0-5-1-4a934413ab5bc54d/extractoptions-config-91643cc08c830b49";
  assert.match(redirects.find(rule => rule.source === old)?.destination ?? "",
    /^\/api\/npm-graindoc-cli-[^/]+\/extractoptions-config-/);
  const destinations = new Set();
  for (const { source, destination } of redirects) {
    assert.ok(routes.has(destination), destination);
    assert.notEqual(source, destination);
    destinations.add(destination);
  }
  for (const path of routes.keys()) {
    if (path.startsWith("/api/npm-graindoc-wasm-")) {
      assert.ok(!destinations.has(path), path);
      continue;
    }
    if (path.startsWith("/api/npm-graindoc-"))
      assert.ok(destinations.has(path), path);
  }
});

test("every chapter is reachable through its section and keeps its own URL", () => {
  const { pages } = JSON.parse(readFileSync("content/docs/meta.json", "utf8"));
  const guides = pages.filter(
    (page) => page !== "api" && !page.startsWith("---"),
  );
  const files = readdirSync("content/docs").filter((name) =>
    name.endsWith(".mdx"),
  );
  assert.deepEqual(guides.map((slug) => slug + ".mdx").sort(), files.sort());
  const redirects = JSON.parse(read("vercel.json")).redirects;
  for (const slug of guides) {
    if (slug === "index") continue;
    const url = "/" + slug;
    assert.ok(!redirects.some((rule) => rule.source === url), url);
    const doc = read(slug + ".html");
    const outline = doc.match(
      /<details class="guide-outline".*?<\/details>/s,
    )?.[0];
    assert.ok(
      outline?.includes('aria-current="page" href="' + url + '"'),
      slug,
    );
  }
});

test("both starting paths are direct and the sample is the published catalog", () => {
  for (const href of ["/hosting", "/react"]) {
    assert.ok(read("index.html").includes('href="' + href + '"'));
    assert.ok(
      read(href.slice(1) + ".html").includes('href="/catalog.api.json"'),
    );
  }
  assert.equal(
    read("catalog.api.json"),
    readFileSync("../../examples/fumadocs/catalog.api.json", "utf8"),
  );
  assert.match(read("react-client.html"), /useGrainClient/);
  assert.match(read("rust.html"), /<details class="checkpoint">/);
});

test("the autocomplete lesson downloads the same catalog as the live picker", () => {
  assert.ok(read("index.html").includes('href="/autocomplete"'));
  assert.ok(read("autocomplete.html").includes('download="grain.gen.ts"'));
  assert.equal(read("grain.gen.ts"), readFileSync("lib/grain.gen.ts", "utf8"));
});
