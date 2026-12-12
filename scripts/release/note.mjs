import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import createPreset from "conventional-changelog-conventionalcommits";
import { CommitParser } from "conventional-commits-parser";
import { output } from "./io.mjs";
import { workspace } from "./plan.mjs";

const preset = createPreset();

export function draft(message, modules) {
  const commit = new CommitParser(preset.parser).parse(message);
  if (!commit.type || !commit.subject) throw new Error("Expected type(package): description");
  const recommendation = preset.whatBump([commit]);
  if (!recommendation) return null;

  const names = new Set(commit.scope?.split(",").map(name => name.trim()));
  if (!names.size) throw new Error("Use the package name as the commit scope or write a changeset manually.");
  const bump = ["major", "minor", "patch"][recommendation.level];
  const lines = ["---"];
  for (const name of names) {
    if (!modules.has(name)) throw new Error(`Unknown or private package scope: ${name}`);
    lines.push(`${JSON.stringify(name)}: ${bump}`);
  }
  lines.push("---", "", commit.subject);
  for (const note of commit.notes) {
    if (note.text !== commit.subject) lines.push("", `Breaking change: ${note.text}`);
  }
  return lines.join("\n") + "\n";
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    options: { message: { type: "string", short: "m" } },
    allowPositionals: true,
  });
  if (positionals.length > 1 || (positionals.length && values.message !== undefined)) {
    throw new Error("Use pnpm release:note [commit] or pnpm release:note -m 'type(package): description'");
  }
  const message = values.message ?? output("git", "show", "-s", "--format=%B", "--end-of-options",
    `${positionals[0] ?? "HEAD"}^{commit}`, "--");
  const note = draft(message, workspace());
  if (note) {
    // Keep the filename stable across amends and refuse to overwrite edited notes.
    const id = createHash("sha256").update(message.trim()).digest("hex").slice(0, 12);
    const path = `.changeset/${id}.md`;
    try {
      writeFileSync(path, note, { flag: "wx" });
      console.log(`Review ${path} and run pnpm release:plan.\n\n${note}`);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      console.log(`Kept existing ${path}. Review it and run pnpm release:plan.`);
    }
  } else {
    console.log("No release recommended for this commit.");
  }
}
