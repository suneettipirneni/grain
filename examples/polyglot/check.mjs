import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const read = (path) => JSON.parse(readFileSync(path));
export function verify(dir) {
  const { packages } = read(join(dir, "shop.json"));
  const manifest = read(join(dir, "api/manifest.json"));
  const catalog = read(
    join(import.meta.dirname, "packages/catalog/package.json"),
  );
  const coordinate = ({ ecosystem, name, version }) =>
    ecosystem + ":" + name + "@" + version;

  assert.deepEqual(packages.map((p) => p.id.name).sort(), [
    "@shop/catalog",
    "@shop/web",
    "shop-core",
    "shop-tools",
  ]);
  assert.deepEqual(
    manifest.packages.map((p) => coordinate(p.id)).sort(),
    packages.map((p) => coordinate(p.id)).sort(),
  );
  assert.equal(
    packages.find((p) => p.id.name === catalog.name).id.version,
    catalog.version,
  );

  function symbol(name, member) {
    const pkg = packages.find((p) => p.id.name === name);
    const record = pkg.symbols.find((s) => s.name === member);
    assert.ok(record, "Missing " + name + "#" + member);
    return record;
  }

  const display = symbol("@shop/web", "display");
  const normalize = symbol("shop-tools", "normalize_title");
  const length = symbol("shop-core", "title_length");
  const book = symbol("@shop/catalog", "Book");
  for (const [from, to] of [
    [display, normalize],
    [normalize, length],
    [length, book],
  ]) {
    assert.ok(
      from.documentation.links.some((link) => link.reference.target === to.id),
      from.name + " should link to " + to.id,
    );
  }
  assert.ok(display.signature.references.some((ref) => ref.target === book.id));
  const pages = readdirSync(join(dir, "reference")).filter((name) =>
    name.endsWith(".md"),
  );
  assert.equal(
    pages.length,
    packages.length + 1,
    "Expected one Markdown page per package and an index",
  );
  console.error("Verified the bookshop links against " + book.id);
}
if (import.meta.main) verify(join(import.meta.dirname, ".grain"));
