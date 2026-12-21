// Browser-only workload. The CLI benchmark separately measures full CI builds.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import reference from "./results/discord-ci.json" with { type: "json" };

const require = createRequire(new URL("../packages/conformance/package.json", import.meta.url));
const { chromium } = require("playwright");
const [checkout, wasm = "packages/wasm", threads = "auto"] = process.argv.slice(2);
assert.ok(threads === "auto" || (/^[1-9]\d*$/.test(threads) && Number.isSafeInteger(Number(threads))), "threads must be auto or a positive integer");
assert.ok(checkout, "Pass the discord.js checkout after building package docs");
const entry = resolve(wasm, "src/index.mjs");
const { build } = await import(pathToFileURL(createRequire(entry).resolve("vite")));
const read = path => readFileSync(path, "utf8");
const hash = value => createHash("sha256").update(value).digest("hex");
const expected = {};
// discord.js uses JS docgen alongside handwritten typings. The browser
// declaration API accepts only the 13 TypeScript declaration build outputs.
const inputs = Object.entries(reference.inputs).filter(([name]) => name !== "discord.js").map(([folder, counts]) => {
  const root = resolve(checkout, "packages", folder);
  const { name, version } = JSON.parse(read(join(root, "package.json")));
  const dir = join(root, "dist-docs");
  const files = Object.fromEntries(readdirSync(dir, { recursive: true }).sort()
    .filter(file => file.endsWith(".d.ts"))
    .map(file => [file.replaceAll("\\", "/"), read(join(dir, file))]));
  assert.equal(Object.keys(files).length, counts.declarations, folder);
  const upstream = JSON.parse(read(join(root, "docs/docs.api.json")));
  assert.equal(upstream.n, name);
  expected[name] = new Set(upstream.ms[0].ms.filter(item => item.k !== "Event").map(item => item.n));
  return { name, version, files };
});
const root = mkdtempSync(join(tmpdir(), "graindoc-web-"));
const browser = await chromium.launch();
try {
  writeFileSync(join(root, "index.html"), '<script type="module" src="/app.js"></script>');
  writeFileSync(join(root, "app.js"), 'window.spawn = () => new Worker(new URL("./worker.js", import.meta.url), { type: "module" });');
  writeFileSync(join(root, "worker.js"), `
    import { generate } from "browser-compiler";
    self.onmessage = async ({data}) => {
      try {
        const results = [];
        for (const input of data) {
          try { results.push(await generate(input)); }
          catch (err) { throw Error(input.name + ": " + err.stack); }
        }
        // Transfer only the audit summary across the browser boundary.
        const rows = results.map(({model, markdown}) => {
          const pkg = model.packages[0];
          return { name: pkg.id.name, pages: Object.keys(markdown).length,
            diagnostics: pkg.diagnostics?.length ?? 0,
            names: [...new Set(pkg.exports.filter(e => e.path.length === 1).map(e => e.path[0]))] };
        });
        postMessage({rows});
      } catch (err) { postMessage({error:String(err)}); }
    };`);
  await build({ root, configFile: false, logLevel: "error", resolve: { alias: { "browser-compiler": entry } },
    worker: { format: "es" }, build: { assetsInlineLimit: 0 } });
  const report = {
    chromium: browser.version(), inputSha256: hash(JSON.stringify(inputs)),
    wasmSha256: hash(readFileSync(resolve(wasm, "dist/grain.wasm32-wasip1.wasm"))),
    declarations: inputs.reduce((sum, p) => sum + Object.keys(p.files).length, 0),
    coldMs: [], warmMs: [],
  };
  for (let i = 0; i < 4; i++) {
    const page = await browser.newPage();
    await page.route("**/*", route => {
      const { origin, pathname } = new URL(route.request().url());
      assert.equal(origin, "https://benchmark.test");
      const file = pathname === "/" ? "index.html" : pathname.slice(1);
      return route.fulfill({ body: readFileSync(join(root, "dist", file)),
        contentType: { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm" }[extname(file)] });
    });
    await page.goto("https://benchmark.test/");
    for (const sample of [report.coldMs, report.warmMs]) {
      const result = await page.evaluate(async ({ inputs, threads }) => {
        const limit = threads === "auto" ? Math.min(4, navigator.hardwareConcurrency || 1) : Number(threads);
        const count = Math.min(limit, inputs.length);
        const groups = Array.from({ length: count }, () => []);
        inputs.forEach((input, index) => groups[index % count].push(input));
        window.workers ??= groups.map(() => window.spawn());
        const start = performance.now();
        const batches = await Promise.all(groups.map((group, i) => new Promise((accept, reject) => {
          const worker = window.workers[i];
          const timer = setTimeout(() => reject(Error("Browser generation timed out")), 120000);
          worker.onerror = event => reject(Error(event.message));
          worker.onmessage = ({data}) => {
            clearTimeout(timer);
            if (data.error) reject(Error(data.error));
            else accept(data.rows);
          };
          worker.postMessage(group);
        })));
        const elapsed = performance.now() - start;
        const rows = new Map(batches.flat().map(row => [row.name, row]));
        return { elapsed, count, rows: inputs.map(input => rows.get(input.name)) };
      }, { inputs, threads });
      report.workers = result.count;
      sample.push(result.elapsed);
      const packages = result.rows.map(({name, names, ...counts}) => ({
        name, ...counts, upstream: expected[name].size, browser: names.length,
        matched: names.filter(key => expected[name].has(key)).length,
      }));
      if (report.packages) assert.deepEqual(packages, report.packages);
      else report.packages = packages;
    }
    await page.close();
  }
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
  rmSync(root, { recursive: true, force: true });
}
