import { createHtmlCache, type Routes } from "./html-cache";
import { AsyncLocalStorage } from "node:async_hooks";
import { fetchManifest, revision, type ReleaseManifest } from "./manifest";
import { type Pin, pinnedAsset } from "./paths";
import type { Decorate } from "./release";
import { publishPack } from "./publication";
import { exactVersion } from "../../../apps/registry-docs/lib/address";
import { gunzipSync } from "node:zlib";
import { buildPack } from "./extract";
import { encode, snapshot, prepareIndex, bindBlocks, type Reference } from "./release";
import type { Selection } from "../../../apps/registry-docs/lib/types";
import { openPack, type Pack } from "./pack";

// A streamed response starts before the package lookup finishes. Only allow
// the background cache writer to persist a completed, validated selection.
export type RenderState = {
  source?: string;
  durable?: Promise<boolean>;
  manifest?: ReleaseManifest;
  refreshing?: boolean;
};

export type CloudflareOptions = Pick<Routes, "latestPackage" | "pinnedPackage"> & {
  catalog: readonly Pin[];
  compiler: string;
  build: string;
  wasm: WebAssembly.Module;
  decorate?: Decorate;
  bucket: {
    get(
      key: string,
    ): Promise<{ arrayBuffer(): Promise<ArrayBuffer>; body: ReadableStream<Uint8Array> } | null>;
    put(key: string, bytes: Uint8Array<ArrayBuffer>): Promise<unknown>;
  };
  assets?: { fetch(url: URL): Promise<Response> };
  caches: { open(name: string): Promise<Pick<Cache, "match" | "put">> };
  waitUntil(job: Promise<unknown>): void;
};
export function createCloudflareAdapter(options: CloudflareOptions) {
  const { catalog, compiler, wasm, caches, waitUntil, bucket, assets, decorate } = options;
  const renderState = new AsyncLocalStorage<RenderState>();
  const serveHtml = createHtmlCache({ ...options, pinnedAsset: (pkg) => pinnedAsset(pkg, compiler) });
  function packKey(pkg: Pin, integrity?: string) {
    return (
      [
        "v2",
        compiler,
        pkg.name + "@" + pkg.version,
        ...(integrity ? [encodeURIComponent(integrity)] : []),
        encodeURIComponent(pkg.entry),
      ].join("/") + ".pack"
    );
  }
  // Only immutable data crosses requests. Never share in-flight Worker I/O.
  const manifests = new Map<string, { expires: number; manifest: ReleaseManifest }>();
  async function latestManifest(name: string) {
    if (!catalog.some((p) => p.name === name)) throw Error("Unknown package");
    const cached = manifests.get(name);
    if (cached && cached.expires > Date.now()) return cached.manifest;
    const manifest = await fetchManifest(name, "latest");
    manifests.set(name, { manifest, expires: Date.now() + 60000 });
    return manifest;
  }
  // Only cache bytes generated for an allowlisted release. Never key on user
  // search strings, forwarded hosts, cookies, or unbounded symbol paths.
  function edgeKey(origin: string, key: string) {
    return new Request(new URL("/_grain/" + encodeURIComponent(key), origin));
  }
  async function writeEdge(key: Request, bytes: Uint8Array<ArrayBuffer>) {
    const store = await caches.open("grain");
    await store.put(key, new Response(bytes, { headers: { "Cache-Control": "public,max-age=31536000" } }));
  }

  // Bound isolate retention to one small, published pack and its navigation
  // index. Never share a promise, a request or a decompression stream.
  type Indexed = { key: string; pack: Pack; index: Reference };
  let recent: Indexed | undefined;
  function unpack(bytes: Uint8Array) {
    return JSON.parse(gunzipSync(bytes, { maxOutputLength: 32 * 1024 * 1024 }).toString("utf8"));
  }
  function select(item: Indexed, selected: Selection) {
    return snapshot(
      bindBlocks(item.index, async (i) => unpack(item.pack.block(i)), decorate),
      selected,
      item.key,
    );
  }
  async function prepare(key: string, pack: Pack) {
    return { key, pack, index: await prepareIndex(unpack(pack.index)) };
  }
  function retain(item: Indexed) {
    if (
      item.pack.index.buffer.byteLength <= 2 * 1024 * 1024 &&
      item.index.release.view.meta.symbols.length <= 15000
    )
      recent = item;
  }

  async function generate(pin: Pin, selected: Selection, latest: boolean, url: URL) {
    const allowed = latest
      ? catalog.find((p) => p.name === pin.name)
      : options.pinnedPackage("/npm/" + pin.name + "/" + pin.version);
    if (
      !allowed ||
      allowed.name !== pin.name ||
      allowed.entry !== pin.entry ||
      allowed.version !== pin.version
    )
      throw Error("Unknown release");
    const name = pin.name;
    const started = Date.now();
    const state = renderState.getStore();
    const manifest = latest ? (state?.manifest ?? (await latestManifest(name))) : undefined;
    if (state) state.manifest = manifest;
    const latestMs = Date.now() - started;
    const data = await resolvePackage(url, allowed, selected, manifest, state?.refreshing);
    if (latest) {
      data.timings.latest = latestMs;
      data.wire.latest = true;
    }
    if (state && data.found && data.cache !== "BYPASS") state.source = data.cache;
    return data;
  }

  async function resolvePackage(
    url: URL,
    pinned: Pin,
    selected: Selection,
    manifest?: ReleaseManifest,
    refreshing = false,
  ) {
    const name = pinned.name;
    if (manifest && manifest.name !== name) throw Error("Unknown selection");
    const pkg = manifest ? { ...pinned, version: manifest.version } : pinned;
    // Worker clocks advance on I/O. These are wall-time checkpoints,
    // not CPU samples. Each mark measures time since the previous one.
    let last = Date.now();
    const timings: Record<string, number> = {};
    function mark(label: string) {
      const now = Date.now();
      timings[label] = now - last;
      last = now;
    }
    const key =
      manifest || !assets ? packKey(pkg, manifest?.integrity) : pinnedAsset(pkg, compiler) + ".pack";
    const request = crypto.randomUUID();
    if (recent?.key === key) {
      const data = await select(recent, selected);
      mark("prepare");
      return { ...data, request, cache: "MEMORY", timings };
    }
    if (!manifest && assets) {
      const res = await assets.fetch(new URL(key, url));
      if (!res.ok) throw Error("Missing pinned pack: " + key);
      const item = await prepare(key, openPack(new Uint8Array(await res.arrayBuffer())));
      const data = await select(item, selected);
      retain(item);
      mark("static");
      return { ...data, request, cache: "STATIC", timings };
    }
    const edge = edgeKey(url.origin, key);
    try {
      const cached = !refreshing && (await caches.open("grain").then((store) => store.match(edge)));
      mark("edge");
      if (cached) {
        const pack = openPack(new Uint8Array(await cached.arrayBuffer()));
        mark("read");
        const item = await prepare(key, pack);
        const data = await select(item, selected);
        retain(item);
        mark("prepare");
        return { ...data, request, cache: "EDGE", timings };
      }
    } catch {
      console.warn("Edge read failed", key);
    }
    try {
      const hit = await bucket.get(key);
      mark("r2");
      if (hit) {
        const bytes = new Uint8Array(await hit.arrayBuffer());
        mark("read");
        const pack = openPack(bytes);
        const item = await prepare(key, pack);
        const data = await select(item, selected);
        retain(item);
        waitUntil(writeEdge(edge, bytes).catch(() => {}));
        mark("prepare");
        return { ...data, request, cache: "HIT", timings };
      }
    } catch {
      console.warn("R2 read failed", key);
    }
    const bytes = await buildPack(wasm, pkg, manifest, mark);
    const pack = openPack(bytes);
    // Staging is deliberately separate from the persistent pack cache.
    // Only the pack download route can see it, never subsequent SSR.
    const publication = publishPack(
      async () => {
        const store = await caches.open("grain-staging");
        await store.put(edge, new Response(bytes, { headers: { "Cache-Control": "public,max-age=60" } }));
      },
      async () => bucket.put(key, bytes),
    );
    const state = renderState.getStore();
    if (state) state.durable = publication.durable;
    waitUntil(publication.nearby);
    const item = await prepare(key, pack);
    waitUntil(
      publication.durable.then((saved) => {
        if (saved) retain(item);
        else console.warn("R2 write failed", key);
      }),
    );
    const data = await select(item, selected);
    let cache = "MISS";
    if (await publication.available) {
      data.wire.publishing = true;
    } else {
      data.wire.fallback = encode(bytes);
      cache = "BYPASS";
    }
    // Worker clocks can stay frozen through synchronous WASM. A split here
    // would incorrectly attribute CPU time to the next network operation.
    mark("compileAndPublish");
    return { ...data, request, cache, timings };
  }

  async function servePack(name: string, request: Request) {
    const pkg = catalog.find((p) => p.name === name);
    const key = new URL(request.url).searchParams.get("v");
    if (!pkg || !key || !validPackKey(pkg, key)) return new Response(null, { status: 404 });
    const edge = edgeKey(new URL(request.url).origin, key);
    const hit =
      (await caches
        .open("grain")
        .then((store) => store.match(edge))
        .catch(() => undefined)) ??
      (await caches
        .open("grain-staging")
        .then((store) => store.match(edge))
        .catch(() => undefined)) ??
      (await bucket.get(key));
    if (!hit) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
    return new Response(hit.body, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Cache-Control": "public,max-age=31536000,immutable",
      },
    });
  }

  // Old HTML must hydrate against the exact published bytes it references, even
  // after latest moves. This endpoint can only read, never generate, a pack.
  function validPackKey(pkg: (typeof catalog)[number], key: string) {
    if (!assets && key === packKey(pkg)) return true;
    if (key.length > 512) return false;
    const parts = key.split("/");
    const coordinate = parts.at(-3);
    if (!coordinate) return false;
    const version = coordinate.slice(coordinate.lastIndexOf("@") + 1);
    if (!exactVersion(version)) return false;
    try {
      const integrity = decodeURIComponent(parts.at(-2)!);
      return (
        /^sha(?:512|384|256|1)-[a-zA-Z0-9+/]{27,86}={0,2}$/.test(integrity) &&
        key === packKey({ ...pkg, version }, integrity)
      );
    } catch {
      return false;
    }
  }

  function handle(request: Request, render: (input: Request) => Response | Promise<Response>) {
    const state: RenderState = {};
    return serveHtml(
      request,
      options.build,
      async (input) => {
        const begin = Date.now();
        const result = await renderState.run(state, () => render(input));
        if (!result.headers.has("X-Grain-Source")) return result;
        const headers = new Headers(result.headers);
        headers.append("Server-Timing", "start;dur=" + (Date.now() - begin));
        return new Response(result.body, { status: result.status, headers });
      },
      () => caches.open("grain-html"),
      waitUntil,
      async () => (state.durable && !(await state.durable) ? undefined : state.source),
      {
        current: () => state.manifest && revision(state.manifest),
        check: async (name) => {
          state.refreshing = true;
          state.manifest = await latestManifest(name);
          return revision(state.manifest);
        },
      },
      assets ? (url) => assets.fetch(url) : undefined,
    );
  }
  return { handle, generate, servePack };
}
