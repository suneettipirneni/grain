import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

// Read only explicitly named files. The Markdown example nests a TS fence.
function snippet(lesson, title) {
  const source = readFileSync("content/docs/" + lesson + ".mdx", "utf8");
  const blocks = [
    ...source.matchAll(/^(`{3,4})\w+ title="([^"]+)"\n([\s\S]*?)^\1$/gm),
  ].filter((match) => match[2] === title);
  if (blocks.length !== 1) throw new Error(lesson + ": expected one " + title);
  return blocks[0][3];
}

function archive(name, files) {
  const dir = mkdtempSync(join(tmpdir(), "catalog-"));
  try {
    for (const [path, content] of Object.entries(files)) {
      const dest = join(dir, name, path);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, content);
    }
    execFileSync(
      "tar",
      ["-czf", resolve("public/" + name + ".tar.gz"), "-C", dir, name],
      {
        env: { ...process.env, COPYFILE_DISABLE: "1" },
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const starter = Object.fromEntries(
  ["package.json", "tsconfig.json", "demo.ts", "src/index.ts"].map((path) => [
    path,
    snippet("start", path),
  ]),
);
archive("catalog-start", starter);
const source = starter["src/index.ts"];
const offset = source.indexOf("/** Find a book");
if (offset < 0) throw new Error("Missing findBook in the starter");
const pkg = JSON.parse(starter["package.json"]);
const install = readFileSync("content/docs/start.mdx", "utf8").match(
  /--save-exact @graindoc\/cli@(\d+\.\d+\.\d+)/,
);
if (!install)
  throw new Error("Expected a pinned CLI install in the first lesson");
pkg.devDependencies["@graindoc/cli"] = install[1];
export function buildCatalogSite(sources) {
  const reader = Object.fromEntries(
    sources.map((name) => [
      "examples/vite-hono/" + name,
      readFileSync(resolve("../../examples/vite-hono", name), "utf8"),
    ]),
  );
  // Apply the same two edits readers make to the unmodified Vite starter.
  const main = "examples/vite-hono/main.tsx";
  const anchor = "      <h2>Signature</h2>";
  if (reader[main].split(anchor).length !== 2)
    throw new Error("Expected one signature heading in the Vite reader");
  const picker = snippet("react-reader", "Picker placement").replace(
    /^./gm,
    "      $&",
  );
  reader[main] =
    snippet("react-reader", "Picker import") +
    reader[main].replace(anchor, picker + anchor);
  reader["examples/vite-hono/LookupChoices.tsx"] =
    snippet("react-reader", "LookupChoices.tsx") +
    "\n" +
    snippet("react-reader", "LookupChoices component");
  archive("catalog-site", {
    ...reader,
    ...starter,
    "package.json": JSON.stringify(pkg, null, 2) + "\n",
    "src/index.ts":
      source.slice(0, offset) +
      snippet("update-reference", "findBook replacement"),
    "demo.ts": snippet("update-reference", "demo.ts"),
    "graindoc.json": snippet("reader", "graindoc.json"),
    "verify.mts": snippet("publish", "verify.mts"),
  });
}
