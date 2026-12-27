import { buildCatalogSite } from "./catalog.mjs";
import "./frameworks.mjs";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

// Include only example sources, never local build outputs or credentials.
execFileSync(
  "tar",
  [
    "-czf",
    resolve("public/bookshop.tar.gz"),
    "-C",
    "../../examples",
    "polyglot/README.md",
    "polyglot/graindoc.json",
    "polyglot/check.mts",
    "polyglot/release.mts",
    "polyglot/package.json",
    "polyglot/pnpm-lock.yaml",
    "polyglot/pnpm-workspace.yaml",
    "polyglot/core/Cargo.toml",
    "polyglot/core/Cargo.lock",
    "polyglot/core/src/lib.rs",
    "polyglot/tools/titles.py",
    ...["catalog", "web"].flatMap((pkg) =>
      ["package.json", "index.d.ts"].map(
        (file) => "polyglot/packages/" + pkg + "/" + file,
      ),
    ),
  ],
  { env: { ...process.env, COPYFILE_DISABLE: "1" } },
);

// Give the standalone reader the same model and source inputs as the preview.
// The local workspace overrides and lockfile stay in the repository.
const root = resolve(".grain/downloads");
const reader = resolve(root, "vite-hono");
mkdirSync(resolve(reader, "input/typescript"), { recursive: true });
const inputs = [
  "catalog.api.json",
  "preview.json",
  "input/catalog.py",
  "input/typescript/package.json",
  "input/typescript/tsconfig.json",
  "input/typescript/index.d.ts",
];
const sources = [
  "package.json",
  "README.md",
  ".gitignore",
  "index.html",
  "main.tsx",
  "runtime.ts",
  "style.css",
  "server.ts",
  "test.ts",
  "vite.config.ts",
  "tsconfig.json",
];
buildCatalogSite(sources.filter((file) => file !== "README.md"));
for (const file of inputs) {
  copyFileSync(resolve("../../examples/fumadocs", file), resolve(reader, file));
}
// The reader serves its generated model independently of the saved Fumadocs example.
const { inputs: languages } = JSON.parse(readFileSync("../../examples/fumadocs/graindoc.json", "utf8"));
const { outputs } = JSON.parse(readFileSync("../../examples/vite-hono/graindoc.json", "utf8"));
writeFileSync(resolve(reader, "graindoc.json"), JSON.stringify({ inputs: languages, outputs }, null, 2));
for (const file of sources) {
  copyFileSync(
    resolve("../../examples/vite-hono", file),
    resolve(reader, file),
  );
}
execFileSync(
  "tar",
  [
    "-czf",
    resolve("public/reader.tar.gz"),
    "-C",
    root,
    ...["graindoc.json", ...inputs, ...sources].map((file) => "vite-hono/" + file),
  ],
  { env: { ...process.env, COPYFILE_DISABLE: "1" } },
);

// The first lessons use the same model without requiring the whole starter.
copyFileSync(resolve(reader, "catalog.api.json"), "public/catalog.api.json");
copyFileSync("lib/grain.gen.ts", "public/grain.gen.ts");
