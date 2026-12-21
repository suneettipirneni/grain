import { createHash } from "node:crypto";
import { chmodSync, cpSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { output, read, run } from "./io.mjs";

export const targets = {
  "x86_64-unknown-linux-musl": "linux-x64",
  "aarch64-unknown-linux-musl": "linux-arm64",
  "x86_64-apple-darwin": "darwin-x64",
  "aarch64-apple-darwin": "darwin-arm64",
  "x86_64-pc-windows-msvc": "win32-x64",
  "aarch64-pc-windows-msvc": "win32-arm64",
};

const cli = JSON.parse(read(new URL("../../packages/cli/package.json", import.meta.url)));
const { name, version, repository, license } = cli;
const root = resolve("dist/releases", version);
const executable = platform => platform.startsWith("win32") ? "grain.exe" : "grain";

function stage(dir, manifest, binary) {
  mkdirSync(join(dir, "bin"), { recursive: true });
  copyFileSync("LICENSE", join(dir, "LICENSE"));
  writeFileSync(join(dir, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
  const dest = join(dir, "bin", binary ? executable(manifest.os[0]) : "grain.cjs");
  copyFileSync(binary ?? "packages/cli/bin/grain.cjs", dest);
  chmodSync(dest, 0o755);
  if (!binary) {
    cpSync("packages/cli/src", join(dir, "src"), { recursive: true });
    copyFileSync("packages/cli/README.md", join(dir, "README.md"));
    copyFileSync(new URL("../../crates/cli/grain.schema.json", import.meta.url), join(dir, "grain.schema.json"));
  }
}

function wrapper(dir) {
  const optionalDependencies = Object.fromEntries(
    Object.values(targets).map(platform => [`${name}-${platform}`, version]),
  );
  // npm pack on this temporary directory cannot resolve pnpm workspace ranges.
  const model = JSON.parse(read(new URL("../../packages/model/package.json", import.meta.url)));
  stage(dir, { ...cli, dependencies: { ...cli.dependencies, [model.name]: "^" + model.version }, optionalDependencies });
}

function native(dir, platform, binary) {
  const [os, cpu] = platform.split("-");
  stage(dir, {
    name: `${name}-${platform}`, version, license, repository,
    description: `Native Grain executable for ${platform}`,
    os: [os], cpu: [cpu], files: ["bin"],
  }, binary);
}

// Run on the native host. Test module resolution, forwarding and the compiled
// version before handing this executable to the Linux packaging job.
function collect(target) {
  const platform = targets[target];
  if (!platform || platform !== `${process.platform}-${process.arch}`)
    throw new Error(`Expected a native runner for ${target}`);
  const file = executable(platform);
  const binary = resolve("target", target, "release", file);
  const dir = mkdtempSync(join(tmpdir(), "grain-smoke-"));
  wrapper(dir);
  native(join(dir, "node_modules", `${name}-${platform}`), platform, binary);
  const actual = output(process.execPath, join(dir, "bin/grain.cjs"), "--version");
  if (actual !== `graindoc ${version}`) throw new Error(`Unexpected CLI version: ${actual}`);
  mkdirSync(join(root, target), { recursive: true });
  // A retry may also build a newer main with the same unreleased CLI version.
  // Keep the artifact from the original version commit in that case.
  const dest = join(root, target, file);
  if (!existsSync(dest)) copyFileSync(binary, dest);
}

function pack(dir) {
  const pkg = JSON.parse(read(join(dir, "package.json")));
  const dest = mkdtempSync(join(tmpdir(), "grain-npm-"));
  const [result] = JSON.parse(output("npm", "pack", dir, "--pack-destination", dest, "--json", "--ignore-scripts"));
  const expected = pkg.os ? executable(pkg.os[0]) : "grain.cjs";
  if (!result.files.some(f => f.path === `bin/${expected}` && (f.mode & 0o111)))
    throw new Error(`Missing executable in ${pkg.name}`);
  return { ...pkg, archive: join(dest, result.filename) };
}

export function packWrapper() {
  const dir = mkdtempSync(join(tmpdir(), "grain-wrapper-"));
  wrapper(dir);
  return pack(dir);
}

export function packNative(target, reuse = false) {
  const platform = targets[target];
  const file = executable(platform);
  const dir = mkdtempSync(join(tmpdir(), "grain-native-"));
  native(dir, platform, join(root, target, file));
  const binary = join(dir, "bin", file);
  const asset = join(root, `grain-${version}-${target}` + (file.endsWith(".exe") ? ".zip" : ".tar.gz"));
  if (reuse) return { ...pack(dir), asset };
  if (file.endsWith(".exe")) run("zip", "-jq", asset, binary, join(dir, "LICENSE"));
  else run("tar", "-czf", asset, "-C", join(dir, "bin"), file, "-C", dir, "LICENSE");
  return { ...pack(dir), asset };
}

export function prepareCli(reuseRelease) {
  mkdirSync(root, { recursive: true });
  const checksum = join(root, "SHA256SUMS");
  if (reuseRelease) {
    // A rebuild may have different bytes. Resume from the original archives.
    run("gh", "release", "download", `grain-cli@${version}`, "--dir", root, "--clobber");
    const hashes = read(checksum).trim().split("\n");
    for (const [target, platform] of Object.entries(targets)) {
      const windows = platform.startsWith("win32");
      const asset = `grain-${version}-${target}` + (windows ? ".zip" : ".tar.gz");
      const path = join(root, asset);
      const digest = createHash("sha256").update(readFileSync(path)).digest("hex");
      if (!hashes.includes(`${digest}  ${asset}`)) throw new Error(`Checksum mismatch: ${asset}`);
      const dir = join(root, target);
      mkdirSync(dir, { recursive: true });
      if (windows) run("unzip", "-oq", path, "grain.exe", "-d", dir);
      else run("tar", "-xzf", path, "-C", dir, "grain");
    }
  }
  const packages = Object.keys(targets).map(target => packNative(target, reuseRelease));
  const assets = packages.map(pkg => pkg.asset);
  writeFileSync(checksum, assets.map(asset =>
    createHash("sha256").update(readFileSync(asset)).digest("hex") + "  " + asset.slice(root.length + 1) + "\n"
  ).join(""));
  return { packages, assets: [...assets, checksum] };
}

if (import.meta.main) collect(process.argv[2]);
