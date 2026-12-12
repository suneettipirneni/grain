import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

type PackageId = { ecosystem: string; name: string; version: string };
type Declaration = {
  id: string;
  name: string;
  documentation: { links?: { reference: { target?: string } }[] };
  signature: { references?: { target?: string }[] };
};
type Model = { packages: { id: PackageId; symbols: Declaration[] }[] };
type Manifest = { packages: { id: PackageId }[] };

const read = <T,>(path: string): T => JSON.parse(readFileSync(path, "utf8"));
export function verify(dir: string) {
  const { packages } = read<Model>(join(dir, "shop.json"));
  const manifest = read<Manifest>(join(dir, "api/manifest.json"));
  const catalog = read<Pick<PackageId, "name" | "version">>(
    join(import.meta.dirname, "packages/catalog/package.json"),
  );
  const coordinate = ({ ecosystem, name, version }: PackageId) =>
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
    packages.find((p) => p.id.name === catalog.name)?.id.version,
    catalog.version,
  );

  function symbol(name: string, member: string) {
    const pkg = packages.find((p) => p.id.name === name);
    const record = pkg?.symbols.find((s) => s.name === member);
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
      from.documentation.links?.some((link) => link.reference.target === to.id),
      from.name + " should link to " + to.id,
    );
  }
  assert.ok(
    display.signature.references?.some((ref) => ref.target === book.id),
  );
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
