import assert from "node:assert/strict";
import test from "node:test";
import { packageHref, selection } from "./address.ts";
import { previewRequest, resolveDeclaration } from "./declarations.ts";
import { signatureDocs } from "./signature-docs.ts";
import { previewDocs } from "./preview-docs.ts";
import { publicDocs } from "./documentation.ts";
import { packageLinks } from "./links.ts";
import { navigationItems } from "./exports.ts";
import { specifier, searchPage, searchRegistry } from "./search.ts";

const text = (value) => ({ kind: "text", text: value });
const paragraph = (...children) => ({ kind: "paragraph", children });
const newline = { kind: "soft-break" };
const id = specifier("react@19.3.1");
const view = {
  entryPoints: () => [{ path: "." }],
  lookup: (path) =>
    path.join(".") === "export=.useState"
      ? [1, 2].map((overload) => ({
          symbol: { kind: "function", overload },
          export: { path },
        }))
      : [],
};
const { hrefFor } = packageLinks({ id, view, graph: {} });

test("useState description drops a preceding line comment and split JSDoc delimiter on both surfaces", () => {
  const intro = "Returns a stateful value, and a function to update it.";
  const docs = {
    markdown: "// convenience overload\n    /**\n" + intro,
    content: [
      paragraph(
        text("// convenience overload"),
        newline,
        text("/"),
        text("*"),
        text("*"),
        newline,
        text(intro),
      ),
    ],
  };
  assert.deepEqual(signatureDocs(docs, {}).documentation.content, [
    paragraph(text(intro)),
  ]);
  assert.deepEqual(previewDocs(docs, hrefFor), [{ text: intro }]);
  assert.equal(docs.content[0].children.length, 7);
});

test("an indented comment delimiter does not replace SetStateAction prose or its links", () => {
  const link = {
    kind: "link",
    reference: { path: ["useState"] },
    children: [text("the hook")],
  };
  const body = paragraph(
    text("Use "),
    { kind: "strong", children: [link] },
    text("."),
  );
  const docs = {
    markdown: "// React Hooks\n\n    /**\nUse {@link useState | the hook}.",
    content: [
      paragraph(text("// React Hooks")),
      { kind: "code-block", children: [text("/**\n")] },
      body,
    ],
  };
  assert.deepEqual(publicDocs(docs).content, [body]);
  const runs = previewDocs(docs, hrefFor);
  assert.deepEqual(runs[1], {
    text: "the hook",
    bold: true,
    href: "/npm/react/19.3.1?symbol=export%3D&symbol=useState",
  });
  const { selected } = previewRequest(runs[1].href);
  assert.equal(resolveDeclaration(view, selected).summary.overload, 1);
  assert.equal(
    resolveDeclaration(view, selection({ symbol: "useState", overload: "2" }))
      .summary.overload,
    2,
  );
});

test("links with code labels and spaced external labels survive Markdown token boundaries", () => {
  const url = "https://example.org/doc";
  const docs = {
    markdown: "{@link " + url + " `example`}",
    content: [
      paragraph(
        text("See {@link " + url + " "),
        { kind: "code", text: "example" },
        text("}."),
      ),
    ],
  };
  assert.deepEqual(previewDocs(docs, hrefFor), [
    { text: "See " },
    { code: true, text: "example", href: url },
    { text: "." },
  ]);
  const spaced = {
    ...docs,
    content: [
      paragraph({
        kind: "link",
        reference: { url: url + " My docs" },
        children: [text(url + " My docs")],
      }),
    ],
  };
  assert.deepEqual(previewDocs(spaced, hrefFor), [
    { text: "My docs", href: url },
  ]);
});

test("summary-only fragments preserve inline code and link labels without unsafe URLs", () => {
  const runs = previewDocs(
    {
      summary:
        "See {@linkcode useState | state} and {@linkplain javascript:alert(1) unsafe} or `void`.",
    },
    hrefFor,
  );
  assert.equal(
    runs.map((run) => run.text).join(""),
    "See state and unsafe or void.",
  );
  assert.equal(runs[1].code, true);
  assert.equal(runs[3].href, undefined);
  assert.equal(runs[5].code, true);
});

test("preview routing preserves scoped names, conditions and nested paths and requires an exact release", () => {
  const scoped = specifier("@discordjs/core@2.7.0");
  const entryPoint = { path: "./api", conditions: ["import", "node"] };
  const target = previewRequest(
    packageHref(scoped, { path: ["A", "method"], entryPoint }),
  );
  assert.deepEqual(target.id, scoped);
  assert.deepEqual(target.selected.entryPoint, entryPoint);
  assert.deepEqual(target.selected.path, ["A", "method"]);
  for (const path of [
    "/npm/pkg/latest?symbol=A",
    "/npm/pkg/1.0.0",
    "https://example.org/npm/pkg/1.0.0?symbol=A",
    "/npm/%GG/1.0.0?id=x",
  ])
    assert.equal(previewRequest(path), undefined);
});

test("search skips invalid releases without losing the registry offset", () => {
  const { items, received } = searchPage({
    objects: [
      {
        package: { name: "chalk", version: "6.0.1" },
        downloads: { weekly: 100 },
      },
      { package: { name: "bad/path", version: "1.0.0" } },
    ],
    total: 2,
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].weekly, 100);
  assert.equal(received, 2);
  assert.equal(specifier("@scope/name").version, "latest");
  assert.equal(specifier("../pkg@1.0.0"), undefined);
});

test("export navigation selects the current overload or the parent of a nested member", () => {
  const entries = [
    {
      export: { path: ["export=", "useState"] },
      symbol: { id: "a", kind: "function", overload: 1 },
    },
    {
      export: { path: ["export=", "useState"] },
      symbol: { id: "b", kind: "function", overload: 2 },
    },
    { export: { path: ["Client"] }, symbol: { id: "c", kind: "class" } },
  ];
  const href = (entry) => "/" + entry.symbol.id;
  const overload = navigationItems(entries, href, { id: "b" }, ["useState"]);
  assert.equal(overload.length, 2);
  assert.equal(overload[0].href, "/b");
  assert.equal(overload[0].active, "page");
  const nested = navigationItems(entries, href, { id: "d" }, [
    "Client",
    "fetch",
  ]);
  assert.equal(nested[1].active, "location");
  assert.equal(nested[1].href, "/c");
  assert.equal(nested[0].active, undefined);
});

test("registry-specific specifiers keep names, versions and preview routes isolated", () => {
  const python = specifier("My_Package.Name==1.2rc3", "pypi");
  assert.deepEqual(python, {
    ecosystem: "pypi",
    name: "my-package-name",
    version: "1.2rc3",
  });
  assert.equal(packageHref(python), "/pypi/my-package-name/1.2rc3");
  const rust = specifier("serde_json@1.0.145", "cargo");
  assert.equal(packageHref(rust), "/cargo/serde_json/1.0.145");
  for (const pkg of [python, rust]) {
    const href = packageHref(pkg, { path: ["Client", "fetch"] });
    assert.deepEqual(previewRequest(href)?.id, pkg);
    assert.deepEqual(previewRequest(href)?.selected.path, ["Client", "fetch"]);
  }
  assert.equal(specifier("serde@next", "cargo"), undefined);
  assert.equal(specifier("requests==1.0/../x", "pypi"), undefined);
  assert.equal(specifier("@scope/pkg@2.0.0", "pypi"), undefined);
  assert.equal(previewRequest("/unknown/pkg/1.0.0?symbol=Client"), undefined);
  assert.equal(previewRequest("/pypi/requests/latest?symbol=get"), undefined);
  assert.equal(
    packageHref(specifier("@scope/pkg@2.0.0")),
    "/npm/@scope/pkg/2.0.0",
  );
});

test("PyPI prefix search puts the exact match first and paginates without duplicates", async () => {
  const { pythonPage } = await import("./registry-search.ts");
  const names = [
    ...Array.from({ length: 20 }, (_, i) => "demo-lib-" + i),
    "demo-lib",
    "other",
    "beta",
  ].sort();
  const first = pythonPage(names, "Demo_lib", 0);
  assert.equal(first.total, 21);
  assert.equal(first.items[0].name, "demo-lib");
  const rest = pythonPage(names, "Demo.Lib", first.received);
  assert.equal(rest.items.length, 3);
  assert.equal(
    new Set([...first.items, ...rest.items].map((p) => p.name)).size,
    21,
  );
});

test("export assignments display their declaration name without rewriting the route or aliases", () => {
  const entries = [
    { export: { path: ["export="] }, symbol: { id: "a", name: "_", kind: "variable" } },
    { export: { path: ["export=", "map"] }, symbol: { id: "b", name: "map", kind: "function" } },
    { export: { path: ["alias"] }, symbol: { id: "c", name: "local", kind: "function" } },
  ];
  const rows = navigationItems(entries, item => "/" + item.export.path.join("/"));
  assert.deepEqual(rows.map(({ label, href }) => [label, href]), [
    ["_", "/export="], ["map", "/export=/map"], ["alias", "/alias"],
  ]);
});

test("unversioned links resolve once and retain the selected entry and overload", async (t) => {
  const { GET } = await import("../app/open/route.ts");
  const selected = {
    entryPoint: { path: "./api", conditions: ["import", "node"] },
    path: ["Client", "login"],
    overload: 2,
    id: "symbol-2",
  };
  const lookup = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.next.revalidate, 300);
    if (url.includes("crates.io"))
      return Response.json({ crate: { name: "serde", max_stable_version: "1.2.3", max_version: "2.0.0-rc" } });
    if (url.includes("pypi.org")) return Response.json({ info: { name: "Some_Pkg", version: "3.4" } });
    return Response.json({ name: "@scope/pkg", version: "4.5.6" });
  });
  for (const [id, version] of [
    [specifier("@scope/pkg"), "4.5.6"],
    [specifier("@scope/pkg@beta"), "4.5.6"],
    [specifier("serde", "cargo"), "1.2.3"],
    [specifier("some-pkg", "pypi"), "3.4"],
  ]) {
    const href = packageHref(id, selected);
    assert.match(href, /^\/open\?/);
    const response = await GET(new Request(new URL(href, "https://grain.local")));
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), packageHref({ ...id, version }, selected));
  }
  const pinned = await GET(new Request("https://grain.local/open?package=react@19.3.1"));
  assert.equal(pinned.headers.get("location"), "/npm/react/19.3.1");
  assert.equal(lookup.mock.callCount(), 4);
  lookup.mock.mockImplementation(async () => Response.json({ name: "react", version: "latest" }));
  const invalid = await GET(new Request("https://grain.local/open?package=react"));
  assert.match(invalid.headers.get("location"), /^\/\?invalid=1/);
});

test("a scoped declaration follows the entry path when another module has the old ID", () => {
  const v10 = { path: "./v10" };
  const points = [{ path: "./v9" }, v10];
  const correct = { name: "Shared", id: "qualified" };
  const scoped = {
    meta: { extensions: { registry: { entry_points: points } } },
    entryPoints: () => [v10],
    summary: () => ({ name: "Shared", id: "unqualified" }),
    lookup: () => [{ symbol: correct, export: { path: ["Shared"] } }],
  };
  const result = resolveDeclaration(scoped, selection({ entry: "./v10", id: "unqualified", symbol: "Shared" }));
  assert.deepEqual(result.entryPoints, points);
  assert.equal(result.summary, correct);
});

test("compact rail URLs round trip overloads, conditions, external links and active rows", async () => {
  const { packNavigation, unpackNavigation } = await import("./exports.ts");
  const overview = "/npm/example/1.0.0?entry=.%2Fv10&condition=import";
  const rows = [
    { label: "Root", kind: "interface", href: overview + "&symbol=Root", active: "location" },
    { label: "run", kind: "function", href: overview + "&symbol=run&id=overload-2", active: "page" },
    { label: "link", kind: undefined, href: "https://example.org/", active: undefined },
  ];
  const packed = packNavigation(rows, overview);
  assert.equal(packed.rows[0][2], 0);
  assert.deepEqual(unpackNavigation(JSON.parse(JSON.stringify(packed))), rows);
});


test("the deferred entry picker keeps every condition set in source order", async () => {
  const { packEntries, unpackEntries } = await import("./exports.ts");
  const points = [".", "./a", "./b"].flatMap(path =>
    [["import", "node"], ["require"]].map(conditions => ({ path, conditions })));
  const packed = packEntries(points);
  assert.equal(packed.paths.length, 3);
  assert.equal(packed.variants.length, 2);
  assert.deepEqual(unpackEntries(packed), points);
});

test("package search never sends a Cargo or Python query to npm", async t => {
  const urls = [];
  t.mock.method(globalThis, "fetch", async url => {
    urls.push(String(url));
    return Response.json({ items: [], total: 0, received: 0 });
  });
  await searchRegistry("tokio", 18, "cargo");
  await searchRegistry("requests", 0, "pypi");
  assert.deepEqual(urls, [
    "/api/search?registry=cargo&q=tokio&from=18",
    "/api/search?registry=pypi&q=requests&from=0",
  ]);
});
