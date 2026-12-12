import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseExcerpt, resolveExcerptReferences } from "@graindocs/model";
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

test("fragment lookups use summaries without loading declaration chunks", async () => {
  const { createFragmentCrawler } = await import("../src/index.mjs");
  const [pkg] = fixture("../../../examples/fumadocs/catalog.api.json").packages;
  const meta = "packages/0000000000000001-0.json",
    chunk = "chunks/0000000000000001-0.json";
  const read = [];
  const crawler = createFragmentCrawler(
    {
      format_version: 1,
      fragment_version: 1,
      packages: [{ id: pkg.id, meta }],
    },
    async (path) => {
      read.push(path);
      assert.equal(path, meta);
      return {
        ...pkg,
        chunks: [chunk],
        symbols: pkg.symbols.map((s) => ({ ...s, chunk: 0 })),
      };
    },
  );
  const view = await crawler.openPackage(pkg.id);
  assert.equal(view.symbolsInExcerpt("Book, Book")[0].name, "Book");
  const sig = pkg.symbols.find((s) => s.name === "findBook").signature;
  assert.ok(
    view
      .resolveExcerpt(sig)
      .parts.some(
        (p) => p.text === "Book" && p.targets[0].symbol.name === "Book",
      ),
  );
  assert.deepEqual(read, [meta]);
});
