import assert from "node:assert/strict";
import { test } from "node:test";
import { parseChangesetFile } from "@changesets/parse";
import semver from "semver";
import { draft } from "./note.mjs";
import { plan, workspace } from "./plan.mjs";

const modules = workspace();
const parse = message => parseChangesetFile(draft(message, modules));

test("Conventional Commits select package bumps for both registries", () => {
  for (const type of ["fix", "perf", "revert"]) {
    const note = parse(`${type}(@graindocs/server): handle missing files`);
    assert.deepEqual(note.releases, [{ name: "@graindocs/server", type: "patch" }]);
    assert.equal(note.summary, "handle missing files");
  }
  const note = parse("feat(grain-core,grain-cli): expand aliases");
  assert.deepEqual(note.releases, [
    { name: "grain-core", type: "minor" }, { name: "grain-cli", type: "minor" },
  ]);
  const batch = plan(modules, [note]);
  assert.equal(batch.find(pkg => pkg.name === "@graindocs/cli").next,
    semver.inc(modules.get("grain-cli").version, "minor"));
});

test("breaking headers and migration footers override the default bump", () => {
  const header = parse("feat(grain-cli)!: remove --legacy");
  assert.equal(header.releases[0].type, "major");
  assert.equal(header.summary, "remove --legacy");
  const footer = parse("fix(@graindocs/model): rename field\n\nBREAKING CHANGE: use key instead of id");
  assert.equal(footer.releases[0].type, "major");
  assert.match(footer.summary, /use key instead of id/);
});

test("skip internal work and never guess the destination", () => {
  for (const type of ["chore", "ci", "build", "docs", "style", "refactor", "test"]) {
    assert.equal(draft(`${type}(release): tidy up`, modules), null);
  }
  assert.throws(() => draft("bad message", modules), /Expected/);
  assert.throws(() => draft("feat: change", modules), /scope/);
  assert.throws(() => draft("fix(grain-core,@grain/conformance): change", modules), /private/);
});
