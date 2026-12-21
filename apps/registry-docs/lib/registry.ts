import type { EntryPoint, PackageId } from "@graindoc/model";
import type { Release, Details } from "./types.ts";
import { artifactStore } from "./artifact-store.ts";
import { bundledReleases } from "./bundled.ts";
import { cache } from "react";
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
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { releaseCrawlerCache } from "./release-crawler.ts";
import { registryHeaders } from "./registry-search.ts";
import { address, exactVersion, validEntry } from "./address.ts";

const run = promisify(execFile);
// Next bundles the page and preview handler separately. Share one cache
// when both run in the same production process, even across bundles.
const cacheKey = Symbol.for("grain.registry.releaseCrawler.v1");
const host = globalThis as typeof globalThis & {
  [cacheKey]?: ReturnType<typeof releaseCrawlerCache>;
};
const releaseCrawler = process.env.NODE_ENV === "production"
  ? (host[cacheKey] ??= releaseCrawlerCache())
  : releaseCrawlerCache();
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

function installerEnv(id: PackageId): Record<string, string> {
  if (id.ecosystem !== "npm") return {};
  // Keep large runtime binaries out of the declaration-only install.
  // Other packages may expose types through optional dependencies.
  return {
    GRAIN_NPM_INSTALLER: "pnpm",
    ...((id.name === "next" || id.name === "prisma") && { npm_config_omit: "optional" }),
  };
}

// Only pass the extractor the paths it needs. Registry downloads are public.
export function hostedEnv(dir: string, stage: string, id: PackageId): NodeJS.ProcessEnv {
  return {
    NODE_ENV: "production",
    ...(id.ecosystem === "npm" && { GRAIN_TYPESCRIPT_BACKEND: "tsrs" }),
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
    npm_config_update_notifier: "false",
    npm_config_ignore_scripts: "true",
    ...installerEnv(id),
  };
}

function bundledReference(id: PackageId) {
  if (!runtime || process.env.GRAIN_CACHE_DIR || id.ecosystem !== "npm") return;
  if (bundledReleases.some(({ name, version }) => id.name === name && id.version === version))
    return join(/*turbopackIgnore: true*/ runtime, "references", `${id.name}@${id.version}`);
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

type Background = (work: () => Promise<void>) => void;

export async function openRelease(
  id: PackageId,
  entryPoint?: EntryPoint,
  onGenerate?: () => void,
  background?: Background,
): Promise<Release> {
  const subpath = id.ecosystem === "npm" && entryPoint && !entryPoint.conditions?.length &&
    entryPoint.path !== "." && validEntry(entryPoint.path) ? entryPoint.path : undefined;
  if (
    !address(id.name, id.version, id.ecosystem) ||
    !exactVersion(id.version, id.ecosystem)
  )
    throw new RegistryError("Invalid package release.");
  // Route selection and tarball installation share one metadata request and
  // one timeout, including outside React renders (previews and the warmer).
  let metadata: ReturnType<typeof npmRelease> | undefined;
  const npmInfo = () => metadata ??= Promise.race([
    npmRelease(id.name, id.version).catch(() => undefined),
    delay(200, undefined, { ref: false }),
  ]);
  const full = releaseSource(id, npmInfo);
  const scoped = subpath ? releaseSource(id, npmInfo, subpath) : undefined;
  const bundled = bundledReference(id);
  const available = (bundled ? await readRelease(bundled, id, true) : undefined) ?? await full.local();
  const covers = (release: Release) => !subpath || release.view.entryPoints().some(point => point.path === subpath);
  if (available && covers(available)) return available;
  if (scoped) {
    const cached = await scoped.local();
    if (cached) return cached;
  }

  // A complete snapshot satisfies any entry. Check both local keys before
  // consulting the network, even when the metadata service is unavailable.
  const complete = available ?? await full.restore();
  if (complete && covers(complete)) return complete;
  if (!scoped || !subpath) return full.build(onGenerate, background);
  const restored = await scoped.restore();
  if (restored) return restored;
  if (complete || process.env.GRAIN_REGISTRY_OFFLINE === "1") return scoped.build(onGenerate, background);

  // Conditional variants can expose different declarations on the same path.
  // Compile one entry only when npm advertises an unconditional type target.
  const data = await npmInfo();
  const advertised = data?.exports?.[subpath];
  const direct = typeof advertised === "string" ? advertised : advertised?.types;
  const narrow = typeof direct === "string" && /\.d\.[cm]?ts$/.test(direct);
  try {
    if (narrow) return await scoped.build(onGenerate, background);
    const release = await full.build(onGenerate, background);
    if (covers(release)) return release;
  } catch (error) {
    if (!(error instanceof RegistryError)) throw error;
  }
  return (narrow ? full : scoped).build(onGenerate, background);
}

type NpmInfo = () => ReturnType<typeof npmRelease>;

// Use the same compiler decision for the cache namespace and CLI arguments.
export function prefersNativeCompiler() {
  const backend = process.env.GRAIN_TYPESCRIPT_BACKEND;
  return Boolean(runtime) || backend === "tsrs" ||
    (!process.env.GRAIN_TYPESCRIPT && backend !== "node" && backend !== "bridge");
}

function releaseSource(id: PackageId, npmInfo: NpmInfo, subpath?: string) {
  // The model cache and compiler are supplied by the Node host at runtime.
  const root = resolve(
    /*turbopackIgnore: true*/ process.env.GRAIN_CACHE_DIR ??
      (runtime ? temporaryCache : "../../.grain/registry-docs-v1"),
  );
  // Invalidate each registry independently when its extracted model changes.
  const native = prefersNativeCompiler();
  const npmRevision = native ? "tsrs-pnpm-v2" : "node-pnpm-v2";
  const coordinate = [
    id.ecosystem === "npm" ? npmRevision : id.ecosystem === "cargo" ? 7 : 9,
    id.ecosystem,
    id.name,
    id.version,
    id.ecosystem === "pypi" ? process.env.GRAIN_PYTHON : subpath,
  ];
  const hash = (parts: typeof coordinate) =>
    createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  const key = hash([subpath ? "registry-subpath-v3" : "registry-cache-v2", ...coordinate]);
  const directory = join(/*turbopackIgnore: true*/ root, key);
  const store = artifactStore(key);
  async function local() {
    const payload = await readRelease(directory, id);
    if (payload || process.env.GRAIN_REGISTRY_OFFLINE !== "1") return payload;
    // Never modify caches from older hosts.
    const legacy = subpath && await readRelease(join(/*turbopackIgnore: true*/ root,
      hash(["registry-cache-v2", ...coordinate])), id);
    const full = legacy || await readRelease(join(/*turbopackIgnore: true*/ root, hash(coordinate)), id);
    if (full || id.ecosystem !== "npm") return full;
    // Offline machines can still have artifacts from before the pnpm migration.
    for (const revision of native ? ["tsrs-pnpm-v1", "tsrs-7.1.0-v1", "node-pnpm-v2", "node-pnpm-v1", 7] : ["node-pnpm-v1", 7]) {
      const previous = [revision, ...coordinate.slice(1)];
      for (const parts of [["registry-subpath-v3", ...previous], ["registry-cache-v2", ...previous], previous]) {
        const cached = await readRelease(join(/*turbopackIgnore: true*/ root, hash(parts)), id);
        if (cached) return cached;
      }
    }
  }

  async function once(work: () => Promise<void>) {
    if (!running.has(directory)) {
      if (running.size >= maxConcurrent)
        throw new RegistryError("The server is generating other packages. Try again shortly.");
      running.set(directory, work().finally(() => running.delete(directory)));
    }
    await running.get(directory);
    return readRelease(directory, id);
  }
  const restore = async () => {
    if (!store && !running.has(directory)) return;
    return once(async () => {
      if (store) await store.restore(root, directory);
    });
  };
  async function build(onGenerate?: () => void, background?: Background) {
    // A concurrent caller may be finishing a restore while we resolve npm metadata.
    if (running.has(directory)) await running.get(directory);
    const payload = await once(async () => {
      if (await local()) return;
      await generate(root, directory, id, npmInfo, subpath, onGenerate);
      if (store) {
        if (background) {
          background(() => store.publish(directory).catch(() => {
            console.warn("[grain] shared artifact upload failed");
          }));
        } else {
          await store.publish(directory).catch(error => {
            if (process.env.GRAIN_REQUIRE_PUBLISH === "1") throw error;
            console.warn("[grain] shared artifact upload failed");
          });
        }
      }
    });
    if (!payload) throw new RegistryError("Graindoc did not produce a usable package index.");
    return payload;
  }
  return { local, restore, build };
}

async function readRelease(
  directory: string,
  id: PackageId,
  compressed = false,
): Promise<Release | undefined> {
  const crawler = await releaseCrawler(directory, compressed);
  if (!crawler) return undefined;
  const [view, graph] = await Promise.all([
    crawler.openPackage(id),
    readFile(join(directory, "dependencies.json"), "utf8").then((text) => JSON.parse(text)),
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
  npmInfo: NpmInfo,
  subpath?: string,
  onGenerate?: () => void,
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
      "node_modules/grain-typescript",
  );
  const args = [
    "registry",
    id.ecosystem === "pypi" ? "pip" : id.ecosystem,
    id.name + "@" + id.version,
    ...(id.ecosystem === "npm"
      ? ["--registry", "https://registry.npmjs.org/", ...(prefersNativeCompiler() ? [] : ["--typescript", compiler])]
      : []),
    "--format",
    "registry-cache",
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
      if (id.ecosystem === "npm" && process.env.GRAIN_REGISTRY_OFFLINE !== "1") {
        const data = await npmInfo();
        if (
          data?.dist?.integrity &&
          (data.types || data.typings || data.exports) &&
          !data.dependencies &&
          !data.peerDependencies &&
          !data.optionalDependencies
        ) {
          if (!runtime) await mkdir(work);
          const metadata = join(work, "release.json");
          await writeFile(metadata, JSON.stringify(data));
          args.push(`--public-tarball=${metadata}`);
        }
      }
      const extraction = run(grain, args, {
        env: runtime ? hostedEnv(runtime, work, id) : {
          ...process.env,
          ...installerEnv(id),
          GRAIN_ARTIFACT_TOKEN: undefined,
        },
        timeout: 120_000,
        maxBuffer: 512 * 1024,
        windowsHide: true,
      });
      onGenerate?.();
      await extraction;
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      const failure = error as import("node:child_process").ExecFileException;
      console.error(
        `[grain] generation failed for ${id.name}@${id.version}`,
        failure.stderr || error.message,
      );
      if (failure.code === "ENOENT")
        throw new RegistryError(
          "The Graindoc executable is missing. Build it or set GRAIN_BIN.",
        );
      if (failure.killed)
        throw new RegistryError("Generation timed out. Try again shortly.");
      throw new RegistryError(
        id.ecosystem === "cargo"
          ? "Graindoc could not read compatible rustdoc data from docs.rs for this release."
          : id.ecosystem === "pypi"
            ? "Graindoc could not extract a Python API from this release’s published wheels."
            : "Graindoc could not generate docs for this release. The package may lack supported TypeScript declarations.",
      );
    }
    try {
      await rm(work, { recursive: true, force: true });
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
    next: { revalidate: suffix ? 2_592_000 : 300 },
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

// The page and cold generator share one exact-version lookup per render.
const npmRelease = cache(async (name: string, version: string) => {
  const response = await fetch(
    `https://registry.npmjs.org/${encodeURIComponent(name)}/${encodeURIComponent(version)}`,
    {
      next: { revalidate: 2_592_000 },
      signal: AbortSignal.timeout(3500),
    },
  );
  if (!response.ok) return;
  const data = await response.json();
  if (data.name === name && data.version === version) return data;
});

// Overview metadata is optional. Cached API pages remain usable offline.
export async function releaseDetails(id: PackageId): Promise<Details> {
  const bundled = bundledReference(id);
  if (bundled) {
    const details = await readFile(join(bundled, "details.json"), "utf8").catch(() => undefined);
    if (details) return JSON.parse(details);
  }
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
    const data = await npmRelease(id.name, id.version);
    if (!data) return {};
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
