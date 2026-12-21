import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { projectDocumentation } from "./project.mjs";
import { validSegment } from "./routes.mjs";

const { positionals: [destination, ...inputs], values: { tag } } = parseArgs({
  allowPositionals: true,
  options: { tag: { type: "string" } },
});
if (!destination || !inputs.length) {
  throw new Error("Usage: node examples/discordjs/export.mjs [--tag main] OUTPUT MODEL.api.json [MODEL.api.json ...]");
}
if (tag && !validSegment(tag)) throw new TypeError("Invalid documentation tag");
const root = resolve(destination);
const packages = [];
for (const filename of inputs) {
  const model = JSON.parse(await readFile(filename, "utf8"));
  if (model.format_version !== 1 || !Array.isArray(model.packages)) {
    throw new TypeError(`Expected a Graindoc v1 model in ${filename}`);
  }
  packages.push(...model.packages);
}
const artifacts = projectDocumentation({ format_version: 1, packages }, { tag });
for (const [key, value] of artifacts()) {
  const file = join(root, key);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(value));
}
