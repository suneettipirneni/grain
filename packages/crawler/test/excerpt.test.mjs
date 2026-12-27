import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseExcerpt, resolveExcerptReferences } from "@graindoc/model";
import { createCrawler } from "../src/index.mjs";
const fixture = (path) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url)));
test("shared excerpt grammar preserves UTF-8 spans, qualification and literals", () => {
  for (const { text, language, names } of fixture(
    "../../../fixtures/excerpts/paths.json",
  )) {
    const parsed = parseExcerpt(text, { language });
    assert.deepEqual(
      parsed.map((p) => p.spelling),
      names,
    );
    for (const { span, spelling } of parsed)
      assert.equal(
        Buffer.from(text)
          .subarray(...span)
          .toString(),
        spelling,
      );
  }
});
test("crawler returns unique declarations, overload candidates, and respects prelinked spans", () => {
  const model = fixture("../../../examples/fumadocs/catalog.api.json");
  const api = createCrawler(model),
    pkg = model.packages[0].id;
  const resolved = api.resolveExcerpt(pkg, "Book and findBook(Book)");
  assert.deepEqual(
    resolved.parts.filter((p) => p.targets.length).map((p) => p.targets.length),
    [1, 2, 1],
  );
  assert.equal(api.symbolsInExcerpt(pkg, "Book and findBook(Book)").length, 3);
  const annotation = {
    text: "Book, Book",
    references: [
      {
        spelling: "Book",
        span: [6, 10],
        reference: { target: resolved.parts[0].targets[0].symbol.id },
      },
    ],
  };
  assert.equal(
    resolveExcerptReferences(annotation, () => {
      throw Error("unexpected lookup");
    }),
    annotation,
  );
  assert.equal(api.resolveExcerpt(pkg, annotation).parts[0].text, "Book, ");
});

test("index lookups resolve examples without reading declaration bodies", async () => {
  const { createPackageView } = await import("../src/index.mjs");
  const [pkg] = fixture("../../../examples/fumadocs/catalog.api.json").packages;
  const view = createPackageView(pkg, () => assert.fail("Unexpected body read"));
  assert.equal(view.symbolsInExcerpt("Book, Book")[0].name, "Book");
  const sig = pkg.symbols.find((s) => s.name === "findBook").signature;
  assert.ok(
    view
      .resolveExcerpt(sig)
      .parts.some(
        (p) => p.text === "Book" && p.targets[0].symbol.name === "Book",
      ),
  );
});
