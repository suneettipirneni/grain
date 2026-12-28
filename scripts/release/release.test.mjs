import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { dependencyOrder, plan, workspace } from "./plan.mjs";

const modules = workspace();
const note = (name, type, summary = "Changed.") => ({
  path: "test.md", releases: [{ name, type }], summary,
});

test("only public modules are eligible, in dependency order", () => {
  const names = [...modules.keys()];
  assert.ok(names.includes("grain-cli"));
  assert.ok(names.includes("@graindoc/server"));
  assert.ok(!names.includes("@grain/conformance"));
  for (const pkg of modules.values()) {
    for (const name of pkg.dependencies) assert.ok(names.indexOf(name) < names.indexOf(pkg.name));
  }
  assert.throws(() => dependencyOrder([{ name: "a", dependencies: ["a"] }]), /cyclic/);
  assert.throws(() => plan(modules, [note("@grain/conformance", "minor")]), /private/);
  assert.throws(() => plan(modules, [note("grain-model", "patch", "")]), /summary/);
  assert.deepEqual(plan(modules, []), []);
});

test("model patches rebuild the CLI and client majors update runtime consumers", () => {
  const batch = plan(modules, [note("grain-model", "patch"), note("@graindoc/client", "major")]);
  assert.deepEqual(batch.map(pkg => pkg.name), ["grain-model", "grain-cli", "@graindoc/cli", "@graindoc/client", "@graindoc/npm", "@graindoc/react", "@graindoc/reference", "@graindoc/server"]);
});

test("highest bump wins and dependency bumps respect pre-1.0 compatibility", () => {
  const graph = dependencyOrder([
    { name: "top", version: "1.0.0", dependencies: ["middle"] },
    { name: "middle", version: "0.0.1", dependencies: ["leaf"] },
    { name: "leaf", version: "0.1.0", dependencies: [] },
  ]);
  const batch = plan(graph, [note("leaf", "minor", "New API."), note("leaf", "patch", "Fix.")]);
  assert.deepEqual(batch.map(pkg => pkg.next), ["0.2.0", "0.0.2", "1.0.1"]);
  assert.deepEqual(batch[0].summaries, ["New API.", "Fix."]);
});

test("version, resume a partially tagged commit, then version again", () => {
  const cwd = mkdtempSync(join(tmpdir(), "grain-release-"));
  const write = (path, data) => writeFileSync(join(cwd, path), data);
  const read = path => readFileSync(join(cwd, path), "utf8");
  const exec = (cmd, ...args) => execFileSync(cmd, args, { cwd, encoding: "utf8" }).trim();
  const git = (...args) => exec("git", ...args);
  const version = () => exec(process.execPath, resolve("scripts/release/version.mjs"), "--write");
  const pending = () => exec(process.execPath, resolve("scripts/release/publish.mjs"), "pending");
  for (const path of [".changeset", "crates/base/src", "crates/consumer/src", "packages/lib"])
    mkdirSync(join(cwd, path), { recursive: true });
  write("Cargo.toml", '[workspace]\nmembers = ["crates/*"]\nresolver = "3"\n[workspace.dependencies]\nbase = { version = "0.1.0", path = "crates/base" }\n');
  for (const name of ["base", "consumer"]) {
    write(`crates/${name}/src/lib.rs`, "");
    write(`crates/${name}/Cargo.toml`, `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2024"\n` +
      (name === "consumer" ? "[dependencies]\nbase.workspace = true\n" : ""));
  }
  write("packages/lib/package.json", '{"name": "@test/lib", "version": "0.1.0"}');
  write(".changeset/first.md", '---\nbase: minor\n"@test/lib": none\n---\nFirst note.');
  exec("cargo", "generate-lockfile", "--offline");
  git("init", "-q");
  git("config", "user.email", "test@example.org");
  git("config", "user.name", "Test");
  git("config", "commit.gpgsign", "false");
  git("add", ".");
  git("commit", "-qm", "fixture");
  version();
  assert.match(read("Cargo.toml"), /version = "0.2.0"/);
  assert.match(read("Cargo.lock"), /name = "consumer"\nversion = "0.1.1"/);
  assert.match(read("crates/consumer/CHANGELOG.md"), /Update base to 0.2.0/);
  git("add", "-A");
  git("commit", "-qm", "chore(release): version packages");
  const sha = git("rev-parse", "HEAD");
  git("tag", "base@0.2.0");
  git("tag", "consumer@0.1.1");
  git("commit", "-q", "--allow-empty", "-m", "fix(@test/lib): repair links");
  assert.equal(pending(), sha);
  git("tag", "@test/lib@0.1.0", sha);
  assert.equal(pending(), "");
  assert.match(version(), /No pending/);
  mkdirSync(join(cwd, ".changeset"), { recursive: true });
  const generate = () => exec(process.execPath, resolve("scripts/release/note.mjs"));
  const path = generate().match(/\.changeset\/\w+\.md/)[0];
  assert.match(read(path), /"@test\/lib": patch/);
  write(path, read(path).replace("repair links", "Another note."));
  assert.match(generate(), /Kept existing/);
  version();
  assert.equal(JSON.parse(read("packages/lib/package.json")).version, "0.1.1");
  assert.match(read("packages/lib/CHANGELOG.md"), /## 0.1.1\n\n- Another note.\n\n## 0.1.0\n\n- First note./);
});

test("Rust CLI, npm launcher and dependency-triggered CLI bumps stay in sync", () => {
  const names = ["grain-cli", "@graindoc/cli"];
  for (const name of names) {
    const batch = plan(modules, [note(name, "minor")]);
    assert.deepEqual(batch.map(pkg => pkg.name), names);
    assert.equal(batch[0].next, batch[1].next);
  }
  assert.deepEqual(plan(modules, [note("grain-server", "patch")]).map(pkg => pkg.name), ["grain-server"]);
  const batch = plan(modules, [note("grain-registry", "patch")]);
  assert.deepEqual(batch.filter(pkg => names.includes(pkg.name)).map(pkg => pkg.name), names);
});
