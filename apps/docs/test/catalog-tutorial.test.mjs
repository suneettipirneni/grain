import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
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

test("the beginner path stays in order and links both downloads", () => {
  const read = (file) => readFileSync("out/" + file + ".html", "utf8");
  const pages = [
    "start",
    "update-reference",
    "reader",
    "react-reader",
    "publish",
  ];
  for (const [index, page] of pages.entries()) {
    const html = read(page);
    assert.ok(
      html.includes("Step " + (index + 1) + " of " + pages.length),
      page,
    );
    assert.ok(read("index").includes('href="/' + page + '"'), page);
  }
  for (const archive of ["catalog-start", "catalog-site"])
    assert.ok(read("index").includes('href="/' + archive + '.tar.gz"'));
});

test("a reader can build, change and publish the TypeScript example", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "catalog-docs-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cwd = join(dir, "catalog-start");
  const done = join(dir, "catalog-site");
  for (const name of ["catalog-start", "catalog-site"])
    execFileSync("tar", ["-xzf", "out/" + name + ".tar.gz", "-C", dir]);

  // Reuse the compiler and CLI from the handbook build, even before release.
  const bin = join(cwd, "node_modules/.bin");
  mkdirSync(bin, { recursive: true });
  symlinkSync(
    resolve("../../node_modules/grain-typescript/bin/tsc"),
    join(bin, "tsc"),
  );
  const cli = resolve(process.env.GRAIN_BIN ?? "../../target/debug/graindoc");
  symlinkSync(cli, join(bin, "graindoc"));
  const run = (cmd, ...args) =>
    execFileSync(cmd, args, {
      cwd,
      encoding: "utf8",
      stdio: "pipe",
      // Keep pnpm from replacing the local tools with registry packages.
      env: { ...process.env, pnpm_config_verify_deps_before_run: "false" },
    });
  const read = (file) => readFileSync(join(cwd, file), "utf8");
  const apply = (file) => copyFileSync(join(done, file), join(cwd, file));
  run("pnpm", "run", "build");
  assert.match(run("pnpm", "start"), /The Left Hand of Darkness/);
  assert.equal(
    JSON.parse(read("package.json")).devDependencies["@graindoc/cli"],
    undefined,
  );
  apply("package.json");
  assert.ok(JSON.parse(read("package.json")).devDependencies["@graindoc/cli"]);
  run(cli, "init");
  run("pnpm", "run", "docs");
  assert.match(
    run(cli, "inspect", "--symbol", "findBook"),
    /findBook\(id: number\): Book/,
  );
  assert.match(run(cli, "inspect", "--symbol", "Book.title"), /title: string/);

  apply("demo.ts");
  assert.throws(() => run("pnpm", "start"), /Book not found/);
  apply("src/index.ts");
  run("pnpm", "run", "docs");
  assert.equal(
    run("pnpm", "start").match(/The Left Hand of Darkness/g)?.length,
    2,
  );
  assert.match(
    run(cli, "inspect", "--symbol", "findBook", "--overload", "2", "--json"),
    /printed ISBN/,
  );

  apply("graindoc.json");
  apply("verify.mts");
  for (const file of [
    "server.ts",
    "test.ts",
    "vite.config.ts",
    "package.json",
  ]) {
    assert.equal(
      readFileSync(join(done, "examples/vite-hono", file), "utf8"),
      readFileSync(join("../../examples/vite-hono", file), "utf8"),
    );
  }
  run("pnpm", "run", "docs");
  const app = join(done, "examples/vite-hono");
  const main = readFileSync(join(app, "main.tsx"), "utf8");
  assert.match(main, /import .*LookupChoices.*from "\.\/LookupChoices.tsx"/);
  assert.match(main, /<LookupChoices[\s\S]*?<h2>Signature/);
  const choices = readFileSync(join(app, "LookupChoices.tsx"), "utf8");
  assert.match(main, /<GrainProvider client=\{client\}[\s\S]*?<Reader \/>\s*<\/GrainProvider>/);
  assert.equal(main.match(/client=\{client\}/g)?.length, 1);
  assert.doesNotMatch(choices, /\bclient\b/);
  assert.match(choices, /useApiNavigation\(pkg/);
  assert.match(choices, /useApiDeclaration\(pkg/);
  const dataset = "examples/vite-hono/.grain/catalog";
  assert.match(
    run(cli, "inspect", dataset + "/model.json", "--symbol", "findBook", "--overload", "2"),
    /printed ISBN/,
  );
  // Run the example's verification script against the real generated model.
  // The app's own tests exercise Hono routes after the Vite build.
  writeFileSync(
    join(cwd, "offline.mts"),
    `
    import { readFileSync } from "node:fs";
    globalThis.fetch = url => {
      if (url.pathname === "/docs/catalog/@example~catalog/findBook/2")
        return new Response('<div id="root"></div>');
      if (!url.pathname.startsWith("/api/grain/catalog/")) throw new Error(url);
      const file = url.pathname.slice("/api/grain/catalog/".length);
      if (file === "missing.json") return new Response(null, {status: 404});
      return new Response(readFileSync("${dataset}/" + file));
    };
  `,
  );
  assert.match(
    run(
      process.execPath,
      "--import",
      "./offline.mts",
      "verify.mts",
      "https://example.org/",
    ),
    /Verified https:\/\/example.org\/docs\/catalog/,
  );

  const report = readFileSync("content/docs/review.mdx", "utf8")
    .split('```json title="catalog-review.json"\n')[1]
    .split("\n```")[0];
  writeFileSync(join(cwd, "catalog-review.json"), report);
  const compare = ["--config", "catalog-review.json"];
  assert.throws(() => run(cli, ...compare), /API report missing/);
  run(cli, ...compare, "--update");
  run(cli, ...compare);
  writeFileSync(
    join(cwd, "src/index.ts"),
    read("src/index.ts")
      .replace("isbn: string): Book;", "isbn: string): Book | undefined;")
      .replace(
        "number | string): Book {",
        "number | string): Book | undefined {",
      ),
  );
  run("pnpm", "run", "build");
  assert.throws(() => run(cli, ...compare));
  assert.match(read(".graindoc/current.api.md"), /undefined/);
  apply("src/index.ts");
  run("pnpm", "run", "docs");
  run(cli, ...compare);
  // The static alternative uses a separate config and Markdown guide.
  const staticSite = readFileSync("content/docs/hosting.mdx", "utf8");
  mkdirSync(join(cwd, "docs"));
  writeFileSync(
    join(cwd, "graindoc.json"),
    staticSite.split('```json title="graindoc.json"\n')[1].split("\n```")[0],
  );
  const guide = staticSite
    .split('````markdown title="docs/index.md"\n')[1]
    .split("\n````")[0];
  writeFileSync(
    join(cwd, "docs/index.md"),
    guide.replace("@link Book", "@link Books"),
  );
  assert.throws(() => run(cli, "check"), /grain-site-link/);
  writeFileSync(join(cwd, "docs/index.md"), guide);
  run(cli, "check");
  run(cli, "build", "--base", "/manual/");
  assert.match(read("site/index.html"), /href="\/manual\/api\/[^"]+\/book-/);
});
