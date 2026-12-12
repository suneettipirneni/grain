import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { workspace } from "./plan.mjs";
import { output, run } from "./io.mjs";
import { packWrapper, prepareCli } from "./native.mjs";

const git = (...args) => output("git", ...args);

export function releases(commit) {
  const paths = git("diff", "--name-only", commit + "^", commit, "--",
    "packages/*/CHANGELOG.md", "crates/*/CHANGELOG.md");
  if (!paths) throw new Error("Release commit has no changelogs");
  return paths.split("\n").map(path => {
    const changelog = git("show", `${commit}:${path}`);
    const [, name, version, body] = changelog.match(/^# (\S+)\n+## (\S+)\n+([\s\S]+)/);
    return { name, version, path, tag: `${name}@${version}`, notes: body.split("\n## ")[0].trim() };
  });
}

// The version commit is the durable queue. Only advance after GitHub has
// created a release tag for every uploaded package in the previous batch.
function pending() {
  const previous = git("log", "--first-parent", "-1", "--format=%H", "--grep=^chore(release): version packages$",
    "--", "crates/*/CHANGELOG.md", "packages/*/CHANGELOG.md");
  if (!previous) return;
  const tags = new Set(git("tag", "--points-at", previous).split("\n"));
  if (releases(previous).some(item => !tags.has(item.tag))) console.log(previous);
}

async function registry(url) {
  const response = await fetch(url, {
    headers: { "User-Agent": "grain-release (https://github.com/suneettipirneni/grain)" },
    signal: AbortSignal.timeout(30000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  return response;
}

function pack(pkg) {
  if (pkg.name === "@graindocs/cli") return packWrapper().archive;
  const dir = mkdtempSync(join(tmpdir(), "grain-pack-"));
  run("pnpm", "--dir", pkg.dir, "pack", "--pack-destination", dir);
  const archive = join(dir, readdirSync(dir)[0]);
  const manifest = JSON.parse(output("tar", "-xOf", archive, "package/package.json"));
  if (manifest.name !== pkg.name || manifest.version !== pkg.version ||
      JSON.stringify(manifest).includes("workspace:")) {
    throw new Error(`Invalid packed manifest for ${pkg.name}`);
  }
  return archive;
}

async function publishNpm(pkg) {
  const archive = pkg.archive ?? pack(pkg);
  const existing = await registry(`https://registry.npmjs.org/${pkg.name}/${pkg.version}`);
  if (!existing) {
    run("npm", "publish", archive, "--access", "public", "--provenance", "--ignore-scripts");
    return;
  }
  const integrity = "sha512-" + createHash("sha512").update(readFileSync(archive)).digest("base64");
  if ((await existing.json()).dist.integrity !== integrity) {
    throw new Error(`Already published with different contents: ${pkg.name}`);
  }
}

async function publishCrate(pkg, commit) {
  const id = `${pkg.name}-${pkg.version}`;
  const existing = await registry(`https://crates.io/api/v1/crates/${pkg.name}/${pkg.version}`);
  if (!existing) {
    run("cargo", "publish", "--locked", "-p", pkg.name);
    return;
  }
  // Cargo regenerates Cargo.lock against the live index during packaging.
  // Check the embedded source revision instead of comparing tarball hashes.
  const archive = await registry(`https://static.crates.io/crates/${pkg.name}/${id}.crate`);
  if (!archive) throw new Error(`Published archive is not yet available: ${id}`);
  const vcs = execFileSync("tar", ["-xzOf", "-", `${id}/.cargo_vcs_info.json`],
    { input: Buffer.from(await archive.arrayBuffer()) });
  const { git: source } = JSON.parse(vcs);
  if (source.sha1 !== commit || source.dirty) throw new Error(`Different source for published ${id}`);
}

async function publish() {
  const commit = git("rev-parse", "HEAD");
  const batch = releases(commit);
  const tags = new Set(git("tag", "--points-at", commit).split("\n"));
  const modules = workspace();
  for (const item of batch) {
    const pkg = modules.get(item.name);
    if (pkg?.version !== item.version || item.path !== pkg.dir + "/CHANGELOG.md")
      throw new Error(`Invalid release entry: ${item.tag}`);
    if (!tags.has(item.tag) && git("tag", "--list", item.tag))
      throw new Error(`Tag already exists on a different commit: ${item.tag}`);
  }
  const launcher = batch.find(item => item.name === "@graindocs/cli");
  const cli = launcher && !tags.has(launcher.tag)
    ? prepareCli(tags.has(`grain-cli@${launcher.version}`)) : null;
  for (const pkg of modules.values()) {
    const item = batch.find(entry => entry.name === pkg.name);
    if (!item || tags.has(item.tag)) continue;
    if (pkg.name === "@graindocs/cli") {
      for (const platform of cli.packages) await publishNpm(platform);
    }
    if (pkg.kind === "npm") await publishNpm(pkg);
    else await publishCrate(pkg, commit);
    run("gh", "release", "create", item.tag, "--title", item.tag, "--target", commit,
      "--notes", item.notes, "--latest=false", ...(pkg.name === "grain-cli" ? cli.assets : []));
  }
}

if (import.meta.main) {
  switch (process.argv[2]) {
    case "pending": pending(); break;
    case "pack":
      for (const pkg of workspace().values()) if (pkg.kind === "npm") pack(pkg);
      break;
    case "publish":
      if (process.env.GITHUB_REF !== "refs/heads/main" || process.env.GITHUB_ACTIONS !== "true")
        throw new Error("Publish only from the main release workflow");
      await publish();
      break;
    default: throw new Error("Expected pending, pack or publish");
  }
}
