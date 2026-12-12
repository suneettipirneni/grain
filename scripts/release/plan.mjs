import { output, read } from "./io.mjs";
import { existsSync, readdirSync } from "node:fs";
import { dirname, relative } from "node:path";
import { parseChangesetFile } from "@changesets/parse";
import semver from "semver";

export function workspace() {
  const metadata = JSON.parse(output("cargo", "metadata", "--locked", "--no-deps", "--format-version", "1"));
  const modules = metadata.packages.filter(pkg => pkg.publish === null).map(pkg => ({
    kind: "cargo", name: pkg.name, version: pkg.version,
    dir: relative(process.cwd(), dirname(pkg.manifest_path)),
    dependencies: pkg.dependencies.filter(dep => dep.path && dep.kind !== "dev").map(dep => dep.name),
  }));
  for (const directory of readdirSync("packages")) {
    const dir = `packages/${directory}`;
    if (!existsSync(`${dir}/package.json`)) continue;
    const pkg = JSON.parse(read(`${dir}/package.json`));
    if (pkg.private) continue;
    const dependencies = Object.entries(pkg.dependencies ?? {})
      .filter(([, range]) => range.startsWith("workspace:")).map(([name]) => name);
    modules.push({ kind: "npm", name: pkg.name, version: pkg.version, dir, dependencies });
  }
  return dependencyOrder(modules);
}

export function dependencyOrder(modules) {
  const pending = new Map(modules.map(pkg => [pkg.name, pkg]));
  const ordered = new Map();
  function visit(name) {
    if (ordered.has(name)) return;
    const pkg = pending.get(name);
    if (!pkg) throw new Error(`Missing, private or cyclic workspace dependency: ${name}`);
    pending.delete(name);
    pkg.dependencies.forEach(visit);
    ordered.set(name, pkg);
  }
  modules.forEach(pkg => visit(pkg.name));
  return ordered;
}

export function changesets() {
  return readdirSync(".changeset")
    .filter(file => file.endsWith(".md") && file !== "README.md")
    .map(file => {
      const path = `.changeset/${file}`;
      return { path, ...parseChangesetFile(read(path)) };
    });
}

const bumps = ["none", "patch", "minor", "major"];

export function plan(modules, notes) {
  const requested = new Map();
  for (const { path, releases, summary } of notes) {
    if (!releases.length || !summary) throw new Error(`${path} needs packages and a summary`);
    for (const { name, type } of releases) {
      const pkg = modules.get(name);
      if (!pkg) throw new Error(`${path}: unknown or private package ${name}`);
      if (type === "none" && existsSync(`${pkg.dir}/CHANGELOG.md`)) {
        throw new Error(`${path}: none is only valid for the first release of ${name}`);
      }
      const change = requested.get(name) ?? { bump: 0, summaries: [] };
      change.bump = Math.max(change.bump, bumps.indexOf(type));
      change.summaries.push(summary);
      requested.set(name, change);
    }
  }

  // The npm launcher and native CLI always ship the same binary.
  const cli = modules.get("grain-cli");
  const launcher = modules.get("@graindocs/cli");
  if (cli && launcher) {
    if (cli.version !== launcher.version) throw new Error("CLI versions must match");
    const changes = [requested.get(cli.name), requested.get(launcher.name)].filter(Boolean);
    if (changes.length) {
      requested.set(cli.name, {
        bump: Math.max(...changes.map(change => change.bump)),
        summaries: [...new Set(changes.flatMap(change => change.summaries))],
      });
    }
  }

  // The executable contains its full Rust dependency graph, even when a
  // compatible library patch does not require a new release of its parents.
  const embedded = new Set();
  function includeCrates(pkg) {
    for (const name of pkg.dependencies) {
      if (embedded.has(name)) continue;
      embedded.add(name);
      includeCrates(modules.get(name));
    }
  }
  if (cli) includeCrates(cli);

  const batch = new Map();
  for (const pkg of modules.values()) {
    if (pkg === launcher && cli) {
      const native = batch.get(cli.name);
      if (native) batch.set(pkg.name, { ...pkg, next: native.next, summaries: native.summaries });
      continue;
    }
    const change = requested.get(pkg.name);
    const dependencies = [...(pkg === cli ? embedded : pkg.dependencies)]
      .map(name => batch.get(name)).filter(Boolean);
    // Cargo's default requirement and pnpm's workspace:^ both follow caret ranges.
    const incompatible = dependencies.some(dep => !semver.satisfies(dep.next, `^${dep.version}`));
    if (!change && !incompatible && !(pkg === cli && dependencies.length)) continue;
    const bump = change ? bumps[change.bump] : "patch";
    const next = bump === "none" ? pkg.version : semver.inc(pkg.version, bump);
    const summaries = [...(change?.summaries ?? [])];
    for (const dep of dependencies) {
      if (dep.next !== dep.version) summaries.push(`Update ${dep.name} to ${dep.next}.`);
    }
    batch.set(pkg.name, { ...pkg, next, summaries });
  }
  return [...batch.values()];
}
