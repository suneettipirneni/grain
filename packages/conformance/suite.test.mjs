import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

function suite(...args) {
  const result = spawnSync(process.execPath, ["suite.mjs", ...args], {
    cwd: import.meta.dirname, encoding: "utf8",
  });
  if (result.error) throw result.error;
  return result;
}

test("select and list specific feature IDs without changing JSON results", () => {
  const args = ["--json", "--feature", "cli-inspect", "--feature", "react-path-query", "--feature", "cli-inspect"];
  const list = suite(...args, "--list");
  assert.equal(list.status, 0, list.stderr);
  const ids = JSON.parse(list.stdout).map(entry => entry.id);
  assert.deepEqual(ids, ["cli-inspect", "react-path-query"]);
  const run = suite(...args, "--minimum", "100");
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.total, 2);
  assert.equal(result.verified, 2);
  assert.deepEqual(result.features.map(entry => entry.id), ids);
});

test("reject unknown features and conflicting profiles before starting checks", () => {
  for (const args of [["--feature", "missing"], ["--feature", "cli-inspect", "--profile", "api-extractor"]]) {
    const result = suite(...args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Unknown feature.*--list/);
    assert.equal(result.stdout, "");
  }
});
