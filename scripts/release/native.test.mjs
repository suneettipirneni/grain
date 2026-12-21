import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { output } from "./io.mjs";

test("each CLI tarball contains only the selected platform executable at the launcher's version", async t => {
  const temp = mkdtempSync(join(tmpdir(), "grain-pack-test-"));
  const original = process.cwd();
  t.after(() => process.chdir(original));
  process.chdir(temp);
  process.env.npm_config_cache = join(temp, "cache");
  mkdirSync("packages", { recursive: true });
  symlinkSync(resolve(original, "packages/cli"), "packages/cli", "dir");
  writeFileSync("LICENSE", readFileSync(resolve(original, "LICENSE")));
  const { packWrapper, prepareCli, targets } = await import("./native.mjs");
  const launcher = packWrapper();
  const manifest = JSON.parse(output("tar", "-xOf", launcher.archive, "package/package.json"));
  assert.equal(manifest.bin.graindoc, "bin/grain.cjs");
  assert.equal(manifest.bin.grain, manifest.bin.graindoc);
  assert.equal(Object.keys(manifest.optionalDependencies).length, 6);
  assert.match(manifest.dependencies["@graindoc/model"], /^\^\d+\./);
  for (const file of [manifest.main, manifest.types, "./src/binary.cjs"]) {
    assert.ok(output("tar", "-xOf", launcher.archive, "package/" + file.slice(2)));
  }
  assert.equal(output("tar", "-xOf", launcher.archive, "package/grain.schema.json"),
    readFileSync(resolve(original, "crates/cli/grain.schema.json"), "utf8").trim());
  for (const [target, platform] of Object.entries(targets)) {
    const dir = join("dist/releases", manifest.version, target);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, platform.startsWith("win32") ? "grain.exe" : "grain"), target);
  }
  const { packages, assets } = prepareCli(false);
  assert.equal(assets.length, 7);
  for (const pkg of packages) {
    const packed = JSON.parse(output("tar", "-xOf", pkg.archive, "package/package.json"));
    assert.equal(manifest.optionalDependencies[packed.name], packed.version);
    const file = packed.os[0] === "win32" ? "grain.exe" : "grain";
    const target = output("tar", "-xOf", pkg.archive, "package/bin/" + file);
    assert.equal(targets[target], packed.os[0] + "-" + packed.cpu[0]);
    assert.equal(packed.name, manifest.name + "-" + targets[target]);
    const content = file.endsWith(".exe") ? output("unzip", "-p", pkg.asset, file)
      : output("tar", "-xOf", pkg.asset, file);
    assert.equal(content, target);
  }
});
