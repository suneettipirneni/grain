import { build } from "esbuild";
import { readFile, mkdir, readdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";

const text = (file) => readFile(file, "utf8");
const encode = (bytes) => bytes.toString("base64");
const json = (value) => JSON.stringify(value).replaceAll("<", "\\u003c");
const read64 = async (file) => encode(await readFile(file));
const wasm = resolve("../../packages/wasm/dist");
const binding = wasm + "/grain.wasip1-browser.js";
const options = {
  bundle: true,
  write: false,
  format: "esm",
  target: "es2022",
  minify: true,
  define: { "import.meta.url": "self.location.href" },
};
const loader = await text(binding);
const start = loader.indexOf("const __wasmUrl =");
const end = loader.indexOf("const __wasmMemory =", start);
if (start < 0 || end < 0) throw Error("Unexpected WASI wrapper. Check the inline asset loader.");
const bytes = await read64(wasm + "/grain.wasm32-wasip1.wasm");
const inline =
  loader.slice(0, start) +
  'const __wasmFile = Uint8Array.from(atob("' +
  bytes +
  '"),c=>c.charCodeAt(0)).buffer;\n' +
  loader.slice(end);
const importer = await build({
  ...options,
  entryPoints: ["importer.js"],
  alias: { "@graindoc/wasm": resolve("../../packages/wasm/src/index.mjs") },
  plugins: [
    {
      name: "inline-compiler",
      setup(b) {
        b.onLoad({ filter: /grain\.wasip1-browser\.js$/ }, () => ({ contents: inline, resolveDir: wasm }));
      },
    },
  ],
});
const engine = await build({ ...options, entryPoints: ["engine.js"] });
const sql = "node_modules/sql.js/dist/";
const worker = Buffer.concat([
  await readFile(sql + "sql-wasm.js"),
  Buffer.from("\n;"),
  engine.outputFiles[0].contents,
]);
const files = {};
for (const path of await readdir("snippets")) files[path] = await text("snippets/" + path);
for (const path of ["client.js", "engine.js", "view-input.js", "NOTICE.txt"]) files[path] = await text(path);
const client = await Promise.all(["client", "app", "map", "library"].map((n) => text(n + ".js")));
let html = await text("page.html");
const assets = {
  STYLE: await text("style.css"),
  CLIENT: client.join("\n"),
  FILES: json(files),
  ICONS: json(JSON.parse(await text("icons.json"))),
  "catalog.gz": existsSync("demo.gz") ? await read64("demo.gz") : "",
  "worker.js": encode(worker),
  "importer.gz": encode(gzipSync(importer.outputFiles[0].contents)),
  "sqlite.wasm": await read64(sql + "sql-wasm.wasm"),
};
for (const font of ["inter", "jetbrains-mono"])
  assets[font + ".woff2"] = await read64(
    "node_modules/@fontsource-variable/" + font + "/files/" + font + "-latin-wght-normal.woff2",
  );
for (const [key, value] of Object.entries(assets)) html = html.replace("__" + key + "__", () => value);
await mkdir("dist", { recursive: true });
await writeFile("dist/index.html", html);
