import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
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
    "polyglot/grain.json",
    "polyglot/check.mjs",
    "polyglot/release.mjs",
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
  "grain.json",
  "input/catalog.py",
  "input/typescript/package.json",
  "input/typescript/index.d.ts",
];
const sources = [
  "package.json",
  "README.md",
  ".gitignore",
  "index.html",
  "main.jsx",
  "runtime.js",
  "style.css",
  "server.mjs",
  "test.mjs",
  "vite.config.mjs",
];
for (const file of inputs) {
  copyFileSync(resolve("../../examples/fumadocs", file), resolve(reader, file));
}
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
    ...[...inputs, ...sources].map((file) => "vite-hono/" + file),
  ],
  { env: { ...process.env, COPYFILE_DISABLE: "1" } },
);
