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

function script(page, filename) {
  const source = guide(page + ".mdx").split(
    '```ts title="' + filename + '"\n',
  )[1];
  assert.ok(source, "Missing " + filename);
  return source.split("\n```")[0];
}

test("guide snippets use TypeScript, ESM and the public package scope", () => {
  for (const name of readdirSync("content/docs").filter((file) =>
    file.endsWith(".mdx"),
  )) {
    for (const [block] of guide(name).matchAll(/^```[^\n]*\n[\s\S]*?^```/gm)) {
      assert.doesNotMatch(
        block,
        /^```(?:jsx?|javascript)\b|--input-type=module\b/,
        name,
      );
      assert.doesNotMatch(
        block,
        /\brequire\s*\(|\bmodule\.exports\b|\.cjs\b|@grain\/(client|crawler|model|react|server|cli|fumadocs)\b/,
        name,
      );
    }
  }
});

test("the downloaded starter runs the TypeScript JSON examples without workspace links", (t) => {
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
  for (const dependency of ["@graindoc/server", "@graindoc/react"]) {
    assert.match(pkg.dependencies[dependency], /^\^?\d+\./);
  }
  for (const file of [
    "main.tsx",
    "server.ts",
    "runtime.ts",
    "test.ts",
    "tsconfig.json",
    "vite.config.ts",
  ]) {
    assert.equal(
      readFileSync(join(app, file), "utf8"),
      readFileSync(join("../../examples/vite-hono", file), "utf8"),
    );
  }
  function run(page, filename) {
    writeFileSync(join(cwd, filename), script(page, filename));
    return execFileSync(process.execPath, [filename], {
      cwd,
      encoding: "utf8",
    });
  }
  mkdirSync(join(app, ".grain/catalog"), { recursive: true });
  copyFileSync(join(app, "catalog.api.json"), join(app, ".grain/catalog/model.json"));
  const result = run("quickstart", "count-symbols.mts");
  assert.match(result, /@example\/catalog \d+/);
  assert.match(result, /catalog-tools \d+/);
  assert.match(run("comments", "inspect-comment.mts"), /ISBN/);
  copyFileSync(join(app, "catalog.api.json"), join(cwd, "catalog.json"));
  const signatures = run("extraction", "inspect.mts");
  assert.match(signatures, /findBook\(id: number\)/);
  assert.match(signatures, /findBook\(isbn: string\)/);
});

test("the handbook verification and measurement scripts work on exported files", () => {
  for (const [page, filename, args, expected] of [
    ["testing", "verify-data.mts", [], /findBook\(isbn: string\).*#Book:interface/],
    [
      "performance",
      "measure.mts",
      ["npm:@example/catalog@1.0.0", "Book"],
      /after refresh .*export interface Book/,
    ],
  ]) {
    const snippet = script(page, filename);
    // Exercise the documented CLI arguments and client without a web server.
    const output = execFileSync(
      process.execPath,
      [
        "--input-type=module-typescript",
        "-",
        "https://example.org/sample",
        ...args,
      ],
      {
        encoding: "utf8",
        input:
          `import { readFile } from "node:fs/promises";
        globalThis.fetch = async url => new Response(await readFile("out" + url.pathname));
        ` + snippet,
      },
    );
    assert.match(output, expected);
  }
});

test("the bookshop link check accepts only the requested catalog release", () => {
  const snippet = script("linking", "check-link.mts");
  const run = (version) =>
    execFileSync(
      process.execPath,
      [
        "--input-type=module-typescript",
        "-",
        "fixtures/build-110.json",
        version,
      ],
      { input: snippet, encoding: "utf8", stdio: "pipe" },
    );
  assert.match(run("1.1.0"), /catalog@1\.1\.0#Book:interface/);
  assert.throws(() => run("1.0.0"), /Requested catalog missing/);
});

test("TypeScript lessons compile against the public hooks and downloadable model", (t) => {
  const cwd = mkdtempSync(join(".grain", "lessons-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  copyFileSync("out/catalog.api.json", join(cwd, "catalog.api.json"));
  const sample = join(cwd, "examples/vite-hono");
  mkdirSync(sample, { recursive: true });
  mkdirSync(join(sample, ".grain/catalog"), { recursive: true });
  copyFileSync("out/catalog.api.json", join(sample, ".grain/catalog/model.json"));
  copyFileSync("out/catalog.api.json", join(cwd, "catalog.json"));
  for (const [page, file] of [
    ["comments", "inspect-comment.mts"],
    ["extraction", "inspect.mts"],
    ["quickstart", "count-symbols.mts"],
    ["testing", "verify-data.mts"],
    ["performance", "measure.mts"],
    ["linking", "check-link.mts"],
    ["sdk", "inspect-client.mts"],
    ["extensions", "extract.mts"],
    ["troubleshooting", "diagnose.mts"],
  ])
    writeFileSync(join(cwd, file), script(page, file));
  const blocks = (page) =>
    [...guide(page + ".mdx").matchAll(/^```tsx[^\n]*\n([\s\S]*?)^```/gm)].map(
      ([, code]) => code,
    );
  const [, , choice, choicesComponent] = blocks("react-reader");
  const [isbnGuide] = blocks("writing-guides");
  writeFileSync(join(cwd, "IsbnGuide.tsx"), isbnGuide);
  writeFileSync(join(cwd, "LookupChoices.tsx"), choice + choicesComponent);
  const [single, summary, picker] = blocks("react");
  const [root, menu, signature, choices, title, catalog] = blocks("react-client");
  copyFileSync("out/grain.gen.ts", join(cwd, "grain.gen.ts"));
  const [bookSignature] = blocks("autocomplete");
  writeFileSync(join(cwd, "lookup.ts"), script("autocomplete", "lookup.ts"));
  writeFileSync(join(cwd, "typed.ts"), script("client", "typed.ts"));
  const client = [...guide("client.mdx").matchAll(/^```ts\n([\s\S]*?)^```/gm)]
    .map(([, code]) => code)
    .filter(code => !code.includes('from "@graindoc/client/server"'));
  writeFileSync(join(cwd, "lookup.mts"), client.join("\n"));
  for (const [name, code] of Object.entries({
    single,
    picker,
    catalog,
    title,
    bookSignature,
    summary: single.replace(/return <pre>.*<\/pre>;/, summary),
    reader: [root, menu, signature, choices].join("\n"),
  }))
    writeFileSync(join(cwd, name + ".tsx"), code);
  writeFileSync(
    join(cwd, "tsconfig.json"),
    JSON.stringify({
      extends: "../../tsconfig.json",
      compilerOptions: { incremental: false },
      include: ["*.tsx", "*.mts", "*.ts"],
    }),
  );
  const result = execFileSync(
    process.execPath,
    ["node_modules/typescript/bin/tsc", "--project", cwd],
    { encoding: "utf8" },
  );
  assert.equal(result, "");
});

for (const framework of ["nextjs", "tanstack-start"]) {
  test(framework + " starter builds static pages from the handbook declarations", (t) => {
    const cwd = mkdtempSync(join(tmpdir(), "grain-starter-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const archive = "out/" + framework + ".tar.gz";
    execFileSync("tar", ["-xzf", archive, "-C", cwd]);
    const read = (file) => readFileSync(join(cwd, framework, file), "utf8");
    const manifest = JSON.parse(read("package.json"));
    assert.match(manifest.scripts.build, /^graindoc && /);
    assert.match(read("catalog/index.d.ts"), /findBook\(isbn: string\)/);
    assert.match(read("reference.mts"), /pages.json/);
    assert.match(read(framework === "nextjs" ? "next.config.ts" : "vite.config.ts"),
      framework === "nextjs" ? /output: "export"/ : /prerender:/);
    const blocks = [...guide(framework + ".mdx").matchAll(/^```\w+ title="([^"]+)"\n([\s\S]*?)^```/gm)];
    assert.ok(blocks.length >= 5);
    for (const [, file, source] of blocks) assert.equal(read(file), source, file);
  });
}
