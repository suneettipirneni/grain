import { fetchManifest, type ReleaseManifest } from "./manifest";
import { type Pin, pinnedAsset } from "./paths";
import type { Decorate } from "./release";
import { exactVersion } from "../../../apps/registry-docs/lib/address";
import { gunzipSync } from "node:zlib";
import { buildPack } from "./extract";
import { encode, openSelection, prepareIndex, bindBlocks, type Reference } from "./release";
import type { Selection } from "../../../apps/registry-docs/lib/types";
import { openPack, type Pack } from "./pack";

export type CloudflareOptions = {
  pinnedPackage(path: string): Pin | undefined;
  /** @deprecated HTML caching belongs to the host. */
  latestPackage?(path: string): Pin | undefined;
  catalog: readonly Pin[];
  compiler: string;
  /** @deprecated Use deployment-scoped CDN caching. */
  build?: string;
  wasm: WebAssembly.Module;
  decorate?: Decorate;
  bucket: {
    get(
      key: string,
    ): Promise<{ arrayBuffer(): Promise<ArrayBuffer>; body: ReadableStream<Uint8Array> } | null>;
    put(key: string, bytes: Uint8Array<ArrayBuffer>): Promise<unknown>;
  };
  assets?: { fetch(url: URL): Promise<Response> };
  /** @deprecated No Cache API binding is needed. */
  caches?: { open(name: string): Promise<Pick<Cache, "match" | "put">> };
  /** @deprecated Packs are saved before returning. */
  waitUntil?(job: Promise<unknown>): void;
};
export function createCloudflareAdapter(options: CloudflareOptions) {
  const { catalog, compiler, wasm, bucket, assets, decorate } = options;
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
  // Bound isolate retention to one small, published pack and its navigation
  // index. Never share a promise, a request or a decompression stream.
  type Indexed = { key: string; pack: Pack; index: Reference };
  let recent: Indexed | undefined;
  function unpack(bytes: Uint8Array) {
    return JSON.parse(gunzipSync(bytes, { maxOutputLength: 32 * 1024 * 1024 }).toString("utf8"));
  }
  function select(item: Indexed, selected: Selection) {
    return openSelection(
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
    return (await open(pin, selected, latest, url)).data;
  }

  /** Keep the view server-side. Only data and explicit projections can cross the wire. */
  async function open(pin: Pin, selected: Selection, latest: boolean, url: URL) {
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
    const manifest = latest ? await latestManifest(name) : undefined;
    const latestMs = Date.now() - started;
    const { view, symbolId, ...data } = await resolvePackage(url, allowed, selected, manifest);
    if (latest) {
      data.timings.latest = latestMs;
      data.wire.latest = true;
    }
    return { view, symbolId, data };
  }

  async function resolvePackage(url: URL, pinned: Pin, selected: Selection, manifest?: ReleaseManifest) {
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
      const { view, symbolId, data } = await select(recent, selected);
      mark("prepare");
      return { view, symbolId, ...data, request, cache: "MEMORY", timings };
    }
    if (!manifest && assets) {
      const res = await assets.fetch(new URL(key, url));
      if (!res.ok) throw Error("Missing pinned pack: " + key);
      const item = await prepare(key, openPack(new Uint8Array(await res.arrayBuffer())));
      const { view, symbolId, data } = await select(item, selected);
      retain(item);
      mark("static");
      return { view, symbolId, ...data, request, cache: "STATIC", timings };
    }
    try {
      const hit = await bucket.get(key);
      mark("r2");
      if (hit) {
        const bytes = new Uint8Array(await hit.arrayBuffer());
        mark("read");
        const pack = openPack(bytes);
        const item = await prepare(key, pack);
        const { view, symbolId, data } = await select(item, selected);
        retain(item);
        mark("prepare");
        return { view, symbolId, ...data, request, cache: "HIT", timings };
      }
    } catch {
      console.warn("R2 read failed", key);
    }
    const bytes = await buildPack(wasm, pkg, manifest, mark);
    const item = await prepare(key, openPack(bytes));
    const { view, symbolId, data } = await select(item, selected);
    // Never advertise a shared pack URL until another isolate can read it.
    try {
      await bucket.put(key, bytes);
      retain(item);
    } catch {
      data.wire.fallback = encode(bytes);
      return { view, symbolId, ...data, request, cache: "BYPASS", timings };
    }
    mark("compileAndPublish");
    return { view, symbolId, ...data, request, cache: "MISS", timings };
  }

  async function servePack(name: string, request: Request) {
    const pkg = catalog.find((p) => p.name === name);
    const key = new URL(request.url).searchParams.get("v");
    const hit = pkg && key && validPackKey(pkg, key) ? await bucket.get(key) : null;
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

  // Assets ignore search strings. A symbol query needs its own SSR response.
  async function serveOverview(request: Request) {
    if (!assets || request.method !== "GET" || !request.headers.get("Accept")?.includes("text/html"))
      return;
    if (
      ["Authorization", "Cookie", "Range", "X-TSR-ServerFn", "Upgrade"].some((h) => request.headers.has(h))
    )
      return;
    const url = new URL(request.url);
    const pin = !url.search && options.pinnedPackage(url.pathname);
    if (!pin) return;
    const asset = await assets.fetch(new URL(pinnedAsset(pin, compiler) + ".html", url));
    if (!asset.ok) return;
    const headers = new Headers(asset.headers);
    headers.set("X-Grain-HTML", "STATIC");
    return new Response(asset.body, { headers });
  }

  /** @deprecated Use serveOverview in the route's GET handler. */
  async function handle(request: Request, render: (input: Request) => Response | Promise<Response>) {
    return (await serveOverview(request)) ?? render(request);
  }
  return { handle, serveOverview, open, generate, servePack };
}
