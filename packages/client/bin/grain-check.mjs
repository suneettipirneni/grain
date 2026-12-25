#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { sqlite } from "../src/sqlite.mjs";
import { checkReferences, references } from "../src/check.mjs";

async function main([file, config, ...guides]) {
  if (!guides.length) throw Error("Usage: grain-check grain.sqlite releases.json guide.mdx [...]");
  const { candidate, baseline } = JSON.parse(await readFile(config, "utf8"));
  if (!candidate) throw Error("Expected a candidate package map");
  const refs = [];
  for (const path of guides) refs.push(...references(path, await readFile(path, "utf8")));
  if (!refs.length) throw Error("No literal ApiLink or ApiSignature references found");
  const db = await sqlite(file, { readOnly: true });
  try {
    const issues = await checkReferences(db, refs, candidate, baseline);
    for (const { file, line, alias, path, status, previous } of issues) {
      console.error(
        file +
          ":" +
          line +
          " " +
          alias +
          ":" +
          path.join(".") +
          " " +
          status +
          (previous ? " (previously " + previous + ")" : ""),
      );
    }
    console.log(refs.length + " checked, " + issues.length + " unresolved");
    if (issues.length) process.exitCode = 1;
  } finally {
    db.close();
  }
}
main(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 2;
});
