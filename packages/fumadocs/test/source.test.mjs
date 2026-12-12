import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { loader } from "fumadocs-core/source";
import { createFromSource } from "fumadocs-core/search/server";
import { createGrainSource } from "../dist/index.js";

const original = JSON.parse(
  readFileSync(
    new URL("../../../examples/fumadocs/catalog.api.json", import.meta.url),
  ),
);
function load(input = original, options) {
  return loader(
    {
      api: createGrainSource(input, options),
      guides: {
        files: [
          {
            type: "page",
            path: "start.mdx",
            data: {
              title: "Start",
              structuredData: { headings: [], contents: [] },
            },
          },
        ],
      },
    },
    { baseUrl: "/handbook" },
  );
}
function page(source, title) {
  const found = source.getPages().find((page) => page.data.title === title);
  assert.ok(found, title);
  return found;
}
function html(source, page, extra = {}) {
  return renderToStaticMarkup(
    page.data.body({ urlFor: (slugs) => source.getPage(slugs)?.url, ...extra }),
  );
}

test("native loader co-locates a guide, two ecosystems, overloads, members and search records", async () => {
  const source = load(original, { prefix: "reference/api" });
  assert.equal(source.getPage(["start"]).type, "guides");
  assert.equal(source.getPage(["reference", "api"]).type, "api");
  const book = page(source, "Book");
  const fn = page(source, "findBook (1)");
  assert.notEqual(fn.url, page(source, "findBook (2)").url);
  const body = html(source, fn);
  assert.ok(body.includes('href="' + book.url + '"'));
  assert.ok(body.includes('id="returns"'));
  assert.ok(html(source, book).includes(page(source, "Book.title").url));
  assert.ok(
    html(source, page(source, "normalize_title")).includes(
      "Remove surrounding whitespace",
    ),
  );
  const pageTree = JSON.stringify(source.getPageTree());
  assert.ok(pageTree.includes(fn.url));
  const params = source.generateParams();
  assert.equal(params.length, source.getPages().length);
  const { GET } = createFromSource(source);
  const res = await GET(
    new Request("http://localhost/api/search?query=whitespace"),
  );
  assert.equal(res.status, 200);
  assert.ok(
    JSON.stringify(await res.json()).includes(
      page(source, "normalize_title").url,
    ),
  );
});

test("alias and cross-package references use the published destination; invisible exports stay out", () => {
  const model = structuredClone(original);
  const [ts, py] = model.packages;
  const book = ts.symbols.find((s) => s.name === "Book");
  const fn = py.symbols[0];
  const edge = { target: book.id };
  fn.signature = {
    text: "é: Book",
    excerpt_references: [{ spelling: "Book", span: [4, 8], reference: edge }],
  };
  fn.documentation.content = [
    { kind: "link", text: "<Book>", reference: edge },
  ];
  py.exports.push({
    path: ["CatalogBook"],
    target: edge,
    entry_point: { path: "./compat", conditions: ["import"] },
  });
  const hidden = {
    ...fn,
    id: "hidden-id",
    name: "Hidden",
    path: ["Hidden"],
    hidden: true,
  };
  py.symbols.push(hidden);
  py.exports.push({ path: ["Hidden"], target: { target: hidden.id } });
  ts.symbols.find((s) => s.name === "title").release = "beta";
  const source = load(model);
  const target = page(source, "Book").url;
  const body = html(source, page(source, "normalize_title"));
  assert.ok(
    body.includes(
      'é: <span class="grain-code-ref"><a href="' + target + '">Book</a>',
    ),
  );
  assert.ok(body.includes("&lt;Book&gt;"));
  assert.ok(
    html(source, page(source, "catalog-tools@1.0.0")).includes(
      'href="' + target + '">./compat · CatalogBook [import]',
    ),
  );
  assert.ok(
    source
      .getPages()
      .every((p) => !["Hidden", "Book.title"].includes(p.data.title)),
  );
  assert.ok(page(load(model, { minimumRelease: "beta" }), "Book.title"));
});

test("Markdown-only docs render safely and unresolved targets retain their text", () => {
  const model = structuredClone(original);
  const fn = model.packages[1].symbols[0];
  fn.documentation = {
    summary: "Usage",
    markdown:
      "**Usage** [guide](/start) [bad](javascript:alert) <script>boom()</script>",
  };
  const source = load(model);
  const body = html(source, page(source, "normalize_title"), {
    resolveLink: (ref) =>
      ref.url === "/start" ? "/handbook/start" : undefined,
  });
  assert.match(body, /<strong>Usage<\/strong>/);
  assert.ok(body.includes('href="/handbook/start"'));
  assert.doesNotMatch(body, /javascript:|<script>/);
  assert.throws(() => createGrainSource(model, { prefix: "../api" }));
  assert.throws(() => createGrainSource({ format_version: 4 }));
});

test("guide components resolve public names and share the same signatures and links as reference pages", () => {
  const api = createGrainSource(original);
  const source = loader(api, { baseUrl: "/manual" });
  const opts = {
    defaultPackage: "@example/catalog",
    urlFor: (slugs) => source.getPage(slugs)?.url,
  };
  const { ApiLink, ApiSignature, ApiSummary } = api.createComponents(opts);
  assert.throws(
    () => ApiLink({ symbol: "findBook" }),
    /Ambiguous Grain export.*overload 2/,
  );
  assert.throws(
    () => ApiLink({ symbol: "renamed" }),
    /Unknown Grain export "renamed"/,
  );
  assert.equal(
    renderToStaticMarkup(
      ApiLink({ symbol: "findBook", overload: 2, children: "by ISBN" }),
    ),
    '<a href="' + page(source, "findBook (2)").url + '">by ISBN</a>',
  );
  assert.ok(
    renderToStaticMarkup(ApiLink({ symbol: ["Book", "title"] })).includes(
      page(source, "Book.title").url,
    ),
  );
  const sig = renderToStaticMarkup(
    ApiSignature({ symbol: "findBook", overload: 2 }),
  );
  assert.ok(sig.includes("isbn:"));
  assert.ok(sig.includes(page(source, "Book").url));
  const summary = renderToStaticMarkup(
    ApiSummary({ package: "catalog-tools", symbol: "normalize_title" }),
  );
  assert.match(summary, /Remove surrounding whitespace/);
  // Additional guide component maps can be scoped to a different host locale.
  const french = api.createComponents({
    ...opts,
    urlFor: (slugs) => "/fr/" + slugs.join("/"),
  });
  assert.match(
    renderToStaticMarkup(french.ApiLink({ symbol: "Book" })),
    /href="\/fr\/api\//,
  );
});

test("authored examples link exact aliases and leave strings, comments and ambiguous overloads plain", () => {
  const api = createGrainSource(original);
  const source = loader(api, { baseUrl: "/docs" });
  const { ApiExample } = api.createComponents({
    urlFor: (slugs) => source.getPage(slugs)?.url,
  });
  const html = renderToStaticMarkup(
    ApiExample({
      package: "@example/catalog",
      language: "typescript",
      code: 'lookup(Book); findBook(); "Book"; // Book',
      symbols: { lookup: { symbol: "findBook", overload: 2 } },
    }),
  );
  assert.equal((html.match(/<a /g) ?? []).length, 2);
  assert.ok(html.includes(page(source, "findBook (2)").url));
  assert.ok(html.includes(page(source, "Book").url));
});
