import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const guide = (name) => readFileSync(join("content/docs", name), "utf8");

test("guide snippets use ESM and the public package scope", () => {
  for (const name of readdirSync("content/docs").filter((file) =>
    file.endsWith(".mdx"),
  )) {
    for (const [block] of guide(name).matchAll(/^```[^\n]*\n[\s\S]*?^```/gm)) {
      assert.doesNotMatch(
        block,
        /\brequire\s*\(|\bmodule\.exports\b|\.cjs\b|@grain\/(client|crawler|model|react|server|cli|fumadocs)\b/,
        name,
      );
    }
  }
});

test("the published starter runs the two ESM JSON examples without workspace links", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "grain-esm-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, "examples"));
  execFileSync("tar", [
    "-xzf",
    "out/reader.tar.gz",
    "-C",
    join(cwd, "examples"),
  ]);
  const app = join(cwd, "examples/vite-hono");
  const pkg = JSON.parse(readFileSync(join(app, "package.json"), "utf8"));
  assert.equal(pkg.type, "module");
  for (const dependency of ["@graindocs/server", "@graindocs/react"]) {
    assert.match(pkg.dependencies[dependency], /^\^?\d+\./);
  }
  const inline = guide("quickstart.mdx").match(
    /node --input-type=module <<'JS'\n([\s\S]*?)\nJS\n/,
  )[1];
  const result = execFileSync(process.execPath, ["--input-type=module"], {
    cwd,
    input: inline,
    encoding: "utf8",
  });
  assert.match(result, /@example\/catalog \d+/);
  assert.match(result, /catalog-tools \d+/);
  mkdirSync(join(cwd, ".grain"));
  copyFileSync(join(app, "catalog.api.json"), join(cwd, ".grain/catalog.json"));
  const script = guide("extraction.mdx").match(
    /```js title="inspect.mjs"\n([\s\S]*?)\n```/,
  )[1];
  writeFileSync(join(cwd, "inspect.mjs"), script);
  const signatures = execFileSync(process.execPath, ["inspect.mjs"], {
    cwd,
    encoding: "utf8",
  });
  assert.match(signatures, /findBook\(id: number\)/);
  assert.match(signatures, /findBook\(isbn: string\)/);
});
