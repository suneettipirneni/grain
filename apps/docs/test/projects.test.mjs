import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

function configs(lesson, filename) {
  const text = readFileSync("content/docs/" + lesson + ".mdx", "utf8");
  return text
    .split('```json title="' + filename + '"\n')
    .slice(1)
    .map((block) => block.split("\n```")[0]);
}

test("the handbook project tutorial works with the exported starters", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "grain-tutorial-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  // Supply only the tutorial compiler, keeping the handbook's own types out.
  mkdirSync(join(cwd, "node_modules"));
  symlinkSync(
    resolve("../../node_modules/grain-typescript"),
    join(cwd, "node_modules/typescript"),
    "junction",
  );
  const examples = join(cwd, "examples");
  mkdirSync(examples);
  for (const archive of ["reader", "bookshop"]) {
    execFileSync("tar", ["-xzf", "out/" + archive + ".tar.gz", "-C", examples]);
  }
  const run = (...args) => {
    const options = { cwd, encoding: "utf8", stdio: "pipe" };
    if (process.env.GRAIN_BIN)
      return execFileSync(resolve(process.env.GRAIN_BIN), args, options);
    return execFileSync(
      "cargo",
      [
        "run",
        "--locked",
        "--quiet",
        "--manifest-path",
        resolve("../../Cargo.toml"),
        "-p",
        "grain-cli",
        "--",
        ...args,
      ],
      options,
    );
  };
  const root = join(cwd, "graindoc.json");
  writeFileSync(join(cwd, "catalog.api.json"), readFileSync("out/catalog.api.json"));
  writeFileSync(root, configs("autocomplete", "graindoc.json")[0]);
  run("fragment", "catalog.api.json", "-o", "public/sample");
  run("typegen", "catalog.api.json", "-o", "src/grain.gen.ts");
  run("typegen", "public/sample", "-o", "src/grain.gen.ts", "--check");
  const download = readFileSync("out/grain.gen.ts", "utf8");
  const generated = () => readFileSync(join(cwd, "src/grain.gen.ts"), "utf8");
  assert.equal(generated(), download);
  run();
  assert.equal(generated(), download);

  const reader = join(examples, "vite-hono");
  const [preview, source] = configs("quickstart", "graindoc.json");
  writeFileSync(root, preview);
  run();
  const manifest = join(reader, ".grain/catalog/manifest.json");
  assert.ok(existsSync(manifest));

  const input = join(reader, "input/typescript/index.d.ts");
  writeFileSync(
    input,
    readFileSync(input, "utf8").replace(
      "Find a book by its ISBN.",
      "Look up a paperback by ISBN.",
    ),
  );
  writeFileSync(root, source);
  const original = readFileSync(manifest, "utf8");
  run();
  assert.notEqual(readFileSync(manifest, "utf8"), original);
  assert.match(
    readFileSync(join(reader, "catalog.api.json"), "utf8"),
    /paperback by ISBN/,
  );

  writeFileSync(
    join(cwd, "reference.json"),
    configs("quickstart", "reference.json")[0],
  );
  run("--config", "reference.json");
  assert.ok(existsSync(join(cwd, ".grain/catalog/index.md")));

  writeFileSync(root, configs("polyglot", "graindoc.json")[0]);
  assert.deepEqual(run("--list").trim().replaceAll("\\", "/").split("\n"), [
    "examples/vite-hono/graindoc.json",
    "examples/polyglot/graindoc.json",
  ]);
  run("--filter", "vite-hono");
  assert.ok(!existsSync(join(examples, "polyglot/.grain")));

  writeFileSync(join(cwd, "review.json"), configs("review", "review.json")[0]);
  assert.throws(() => run("--config", "review.json"), /API report missing/);
  run("--config", "review.json", "--update");
  run("--config", "review.json");
  assert.match(
    readFileSync(join(cwd, "etc/catalog.api.md"), "utf8"),
    /findBook/,
  );
});
