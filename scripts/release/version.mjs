import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import { changesets, plan, workspace } from "./plan.mjs";
import { read, run } from "./io.mjs";

const notes = changesets();
const batch = plan(workspace(), notes);
for (const { name, version, next } of batch) console.log(`${name} ${version} -> ${next}`);
if (!batch.length) console.log("No pending changesets.");
if (!process.argv.includes("--write") || !batch.length) process.exit(0);

let root = read("Cargo.toml");
for (const { kind, dir, name, version, next, summaries } of batch) {
  if (version !== next) {
    const cargo = kind === "cargo";
    const path = `${dir}/${cargo ? "Cargo.toml" : "package.json"}`;
    const key = cargo ? "version =" : '"version":';
    const old = read(path);
    const updated = old.replace(`${key} "${version}"`, `${key} "${next}"`);
    if (updated === old) throw new Error(`Cannot update version in ${path}`);
    writeFileSync(path, updated);
    if (cargo) {
      root = root.replace(`${name} = { version = "${version}",`, `${name} = { version = "${next}",`);
    }
  }

  const path = `${dir}/CHANGELOG.md`;
  const history = existsSync(path) ? read(path).replace(/^# .*\n+/, "") : "";
  const items = summaries.map(text => "- " + text.replaceAll("\n", "\n  ")).join("\n");
  writeFileSync(path, `# ${name}\n\n## ${next}\n\n${items}\n\n${history}`.trimEnd() + "\n");
}

if (root !== read("Cargo.toml")) writeFileSync("Cargo.toml", root);
if (batch.some(pkg => pkg.kind === "cargo" && pkg.next !== pkg.version)) {
  // Update local versions in Cargo.lock without upgrading third-party crates.
  run("cargo", "tree", "--workspace", "--offline", "--depth", "0");
}
for (const { path } of notes) unlinkSync(path);
