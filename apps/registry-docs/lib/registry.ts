import type { EntryPoint, PackageId } from "@graindocs/model";
import type { Release, Details } from "./types.ts";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  statfs,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { createFragmentCrawler } from "@graindocs/crawler";
import { registryHeaders } from "./registry-search.ts";
import { address, exactVersion, validEntry } from "./address.ts";

const run = promisify(execFile);
const running = new Map<string, Promise<void>>();
const maxConcurrent = 2;
const runtime =
  process.env.VERCEL === "1"
    ? resolve(/*turbopackIgnore: true*/ ".grain-runtime")
    : undefined;
const temporaryCache = join(tmpdir(), "grain-registry");

// A warm function can outlive hundreds of requests. Reserve space for the
// next extraction without removing recent models being streamed to clients.
async function reclaimSpace(root: string) {
  const { bavail, bsize } = await statfs(root);
  if (bavail * bsize > 256 * 1024 * 1024) return;
  const cutoff = Date.now() - 5 * 60_000;
  for (const key of await readdir(root)) {
    if (!/^(?:[a-f0-9]{64}|\.generating-[a-zA-Z0-9]+)$/.test(key)) continue;
    const path = join(root, key);
    const entry = await stat(path).catch(() => null);
    if (entry && entry.mtimeMs < cutoff)
      await rm(path, { recursive: true, force: true });
  }
}

// Only pass the extractor the paths it needs. Registry downloads are public.
function hostedEnv(dir: string, stage: string): NodeJS.ProcessEnv {
  return {
    NODE_ENV: "production",
    PATH: [
      join(dir, "bin"),
      dirname(process.execPath),
      "/usr/bin",
      "/bin",
    ].join(":"),
    LD_LIBRARY_PATH: join(dir, "lib"),
    HOME: stage,
    TMPDIR: stage,
    GRAIN_PYTHON: join(dir, "python/bin/python3.13"),
    npm_config_cache: join(stage, ".npm"),
    npm_config_update_notifier: "false",
    npm_config_ignore_scripts: "true",
  };
}

export class RegistryError extends Error {}

export async function releaseFor(id: PackageId) {
  if (exactVersion(id.version, id.ecosystem)) return id;
  if (id.ecosystem !== "npm") {
    const data = await metadata(id).catch(() => null);
    const result =
      id.ecosystem === "cargo"
        ? address(
            data?.crate?.name,
            data?.crate?.max_stable_version ?? data?.crate?.max_version,
            "cargo",
          )
        : address(data?.info?.name, data?.info?.version, "pypi");
    if (!result || !exactVersion(result.version, id.ecosystem))
      throw new RegistryError(
        "Could not find that package or resolve its latest release.",
      );
    return result;
  }
  const url = `https://registry.npmjs.org/${encodeURIComponent(id.name)}/${encodeURIComponent(id.version)}`;
  let response;
  try {
    response = await fetch(url, {
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new RegistryError(
      "The npm registry could not be reached. Try an exact version or retry shortly.",
    );
  }
  if (!response.ok)
    throw new RegistryError(`npm did not find ${id.name}@${id.version}.`);
  const published = await response.json();
  if (published.name !== id.name || !exactVersion(published.version))
    throw new RegistryError("npm returned an invalid package release.");
  return { ...id, version: published.version };
}

export async function openRelease(id: PackageId, entryPoint?: EntryPoint) {
  if (id.ecosystem !== "npm") return loadRelease(id);
  try {
    const full = await loadRelease(id);
    if (
      !entryPoint ||
      full.view.entryPoints().some((route) => route.path === entryPoint.path)
    )
      return full;
    if (entryPoint.conditions?.length) return full;
  } catch (error) {
    if (
      !entryPoint ||
      entryPoint.path === "." ||
      entryPoint.conditions?.length ||
      !(error instanceof RegistryError)
    )
      throw error;
  }
  if (!entryPoint || entryPoint.path === "." || !validEntry(entryPoint.path)) {
    throw new RegistryError("That entry point is unavailable.");
  }
  return loadRelease(id, entryPoint.path);
}

async function loadRelease(id: PackageId, subpath?: string) {
  if (
    !address(id.name, id.version, id.ecosystem) ||
    !exactVersion(id.version, id.ecosystem)
  )
    throw new RegistryError("Invalid package release.");
  // The model cache and compiler are supplied by the Node host at runtime.
  const root = resolve(
    /*turbopackIgnore: true*/ process.env.GRAIN_CACHE_DIR ??
      (runtime ? temporaryCache : "../../.grain/registry-docs-v1"),
  );
  // Invalidate each registry independently when its extracted model changes.
  const coordinate = [
    id.ecosystem === "npm" ? 6 : id.ecosystem === "cargo" ? 7 : 9,
    id.ecosystem,
    id.name,
    id.version,
    id.ecosystem === "pypi" ? process.env.GRAIN_PYTHON : subpath,
  ];
  const key = createHash("sha256")
    .update(JSON.stringify(coordinate))
    .digest("hex");
  const directory = join(/*turbopackIgnore: true*/ root, key);
  let payload = await readRelease(directory, id);
  if (!payload) {
    if (!running.has(key)) {
      if (running.size >= maxConcurrent)
        throw new RegistryError(
          "The server is generating other packages. Try again shortly.",
        );
      running.set(
        key,
        generate(root, directory, id, subpath).finally(() =>
          running.delete(key),
        ),
      );
    }
    await running.get(key);
    payload = await readRelease(directory, id);
  }
  if (!payload)
    throw new RegistryError("Grain did not produce a usable package index.");
  return payload;
}

async function readRelease(
  directory: string,
  id: PackageId,
): Promise<Release | undefined> {
  const readJson = async (path: string) =>
    JSON.parse(await readFile(join(directory, path), "utf8"));
  let manifest;
  try {
    manifest = await readJson("manifest.json");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  const crawler = createFragmentCrawler(manifest, readJson);
  const [view, graph] = await Promise.all([
    crawler.openPackage(id),
    readJson("dependencies.json"),
  ]);
  if (!view)
    throw new RegistryError(
      "The generated model is missing the requested release.",
    );
  return { view, graph, id };
}

async function generate(
  root: string,
  directory: string,
  id: PackageId,
  subpath?: string,
) {
  await mkdir(root, { recursive: true });
  if (runtime && root === temporaryCache) await reclaimSpace(root);
  const stage = await mkdtemp(join(root, ".generating-"));
  const work = join(stage, ".work");
  const grain = resolve(
    /*turbopackIgnore: true*/ process.env.GRAIN_BIN ??
      (runtime ? join(runtime, "bin/grain") : "../../target/debug/grain"),
  );
  const compiler = resolve(
    /*turbopackIgnore: true*/ process.env.GRAIN_TYPESCRIPT ??
      (runtime ? join(runtime, "typescript") : "node_modules/grain-typescript"),
  );
  const args = [
    "registry",
    id.ecosystem === "pypi" ? "pip" : id.ecosystem,
    id.name + "@" + id.version,
    ...(id.ecosystem === "npm"
      ? ["--registry", "https://registry.npmjs.org/", "--typescript", compiler]
      : []),
    "--format",
    "local-fragments",
    "--output",
    stage,
    "--graph",
    join(stage, "dependencies.json"),
    "--minimum",
    "public",
    "--include-referenced",
  ];
  if (process.env.GRAIN_REGISTRY_OFFLINE === "1") args.push("--offline");
  if (subpath) args.push("--subpath", subpath);
  try {
    console.info(
      `[grain] generating ${id.name}@${id.version}${subpath ? ` ${subpath}` : ""}`,
    );
    try {
      if (runtime) await mkdir(work);
      await run(grain, args, {
        env: runtime ? hostedEnv(runtime, work) : undefined,
        timeout: 120_000,
        maxBuffer: 512 * 1024,
        windowsHide: true,
      });
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      const failure = error as import("node:child_process").ExecFileException;
      console.error(
        `[grain] generation failed for ${id.name}@${id.version}`,
        failure.stderr || error.message,
      );
      if (failure.code === "ENOENT")
        throw new RegistryError(
          "The Grain executable is missing. Build it or set GRAIN_BIN.",
        );
      if (failure.killed)
        throw new RegistryError("Generation timed out. Try again shortly.");
      throw new RegistryError(
        id.ecosystem === "cargo"
          ? "Grain could not read compatible rustdoc data from docs.rs for this release."
          : id.ecosystem === "pypi"
            ? "Grain could not extract a Python API from this release’s published wheels."
            : "Grain could not generate docs for this release. The package may lack supported TypeScript declarations.",
      );
    }
    try {
      if (runtime) await rm(work, { recursive: true, force: true });
      await rename(stage, directory);
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code !== "EEXIST" && code !== "ENOTEMPTY") throw error;
    }
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

async function metadata(id: PackageId) {
  const suffix =
    id.version === "latest" ? "" : "/" + encodeURIComponent(id.version);
  const url =
    id.ecosystem === "cargo"
      ? "https://crates.io/api/v1/crates/" + id.name + suffix
      : "https://pypi.org/pypi/" + id.name + suffix + "/json";
  const response = await fetch(url, {
    headers: registryHeaders,
    next: { revalidate: 300 },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new RegistryError("Registry metadata unavailable");
  return response.json();
}

function site(value: unknown) {
  return typeof value === "string" && /^https?:\/\//i.test(value)
    ? value
    : undefined;
}

// Overview metadata is optional. Cached API pages remain usable offline.
export async function releaseDetails(id: PackageId): Promise<Details> {
  if (process.env.GRAIN_REGISTRY_OFFLINE === "1") return {};
  try {
    if (id.ecosystem !== "npm") {
      const data = await metadata(id);
      if (id.ecosystem === "cargo") {
        const v = data.version;
        return {
          description: v.description,
          license: v.license,
          homepage:
            site(v.homepage ?? v.documentation) ??
            "https://docs.rs/" + id.name + "/" + id.version + "/",
          repository: site(v.repository),
          dependencies: [],
        };
      }
      const info = data.info;
      const links = info.project_urls ?? {};
      const dependencies = Array.from(
        new Set<string>(
          (info.requires_dist ?? []).flatMap((req: string) => {
            if (/\bextra\s*==/.test(req)) return [];
            const pkg = address(
              req.match(/^[a-z0-9._-]+/i)?.[0],
              "latest",
              "pypi",
            );
            return pkg ? [pkg.name] : [];
          }),
        ),
      );
      return {
        description: info.summary,
        license: (info.license_expression || info.license)?.slice(0, 80),
        homepage: site(links.Homepage ?? info.home_page ?? links.Documentation),
        repository: site(
          links.Source ?? links.Repository ?? links["Source Code"],
        ),
        dependencies,
      };
    }
    const response = await fetch(
      `https://registry.npmjs.org/${encodeURIComponent(id.name)}/${encodeURIComponent(id.version)}`,
      {
        next: { revalidate: 86400 },
        signal: AbortSignal.timeout(3500),
      },
    );
    if (!response.ok) return {};
    const data = await response.json();
    if (data.name !== id.name || data.version !== id.version) return {};
    const repository =
      typeof data.repository === "string"
        ? data.repository
        : data.repository?.url;
    return {
      description:
        typeof data.description === "string"
          ? data.description.slice(0, 500)
          : "",
      license:
        typeof data.license === "string"
          ? data.license.slice(0, 80)
          : undefined,
      homepage: site(data.homepage),
      repository: site(
        typeof repository === "string"
          ? repository.replace(/^git\+/, "").replace(/\.git$/, "")
          : "",
      ),
      dependencies: Object.keys(data.dependencies ?? {}).filter((name) =>
        address(name, "latest"),
      ),
    };
  } catch {
    return {};
  }
}
