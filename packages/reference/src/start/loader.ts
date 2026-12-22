import { querySymbol } from "../query";
import type { Decorate, Snapshot } from "../release";
import { createLocalCache } from "./local";
import { createPinCache } from "./pins";
import type { ReferenceCatalog } from "./catalog";
import { prepareAncestry } from "../../../../apps/registry-docs/components/type-ancestry";
import { hydrateReference, stableReference, type Reference } from "../release";
import { resolveDeclaration } from "../../../../apps/registry-docs/lib/declarations";
import type { Selection } from "../../../../apps/registry-docs/lib/types";
import { npmPage } from "../../../../apps/registry-docs/client/npm/release";

export type ServerResult = {
  wire: Snapshot;
  request: string;
  cache: string;
  timings: Record<string, number>;
  found: boolean;
  description?: string;
};
export type LoaderOptions = {
  site: ReferenceCatalog;
  compiler: string;
  extract: (href: string) => Promise<ServerResult>;
  decorate?: Decorate;
  development?: boolean;
  streamAfterMs?: number | false;
};

export type Loaded = { href: string } & (
  | { source: "server"; data: ServerResult }
  | { source: "stream"; stream: Promise<ServerResult> }
  | { source: "local"; reference: Reference; data?: ServerResult }
  | { source: "dependency"; reference: Reference }
  | { source: "client" }
);

async function prepareSymbol(reference: Reference, selected: Selection) {
  const { view } = reference.release;
  const { summary } = resolveDeclaration(view, selected);
  const symbol = summary && (await querySymbol(view, summary.id));
  if (symbol?.signature.heritage?.length) await prepareAncestry(view, symbol).promise;
}

export function createLoader({
  site,
  compiler,
  extract,
  decorate,
  development,
  streamAfterMs = 40,
}: LoaderOptions) {
  const { target, homeReference } = site;
  const cache = createLocalCache(site);
  const { activeReference, local, downloadPack } = cache;
  const { openPin, warmSibling } = createPinCache(site.pins, compiler, cache, decorate);
  // Let fast cache hits render directly. Slower requests stream the same
  // promise through Suspense, without starting a second extraction.
  async function renderOnServer(href: string): Promise<Loaded> {
    const result = extract(href);
    if (streamAfterMs === false) return { href, source: "server", data: await result };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), streamAfterMs);
      });
      const data = await Promise.race([result, deadline]);
      return data ? { href, source: "server", data } : { href, source: "stream", stream: result };
    } finally {
      clearTimeout(timer);
    }
  }

  async function openDependency(
    href: string,
    { id, selected }: ReturnType<typeof target>,
  ): Promise<Loaded> {
    if (!id) return { href, source: "client" };
    const { release, details } = await npmPage(id, selected.entryPoint);
    if (!release) return { href, source: "client" };
    const browser = stableReference({ release, details }, release.view.symbol.bind(release.view));
    await prepareSymbol(browser, selected);
    return { href, source: "dependency", reference: browser };
  }

  async function resolveReference(href: string): Promise<Loaded> {
    const route = target(href);
    const { pkg, selected, latest } = route;
    if (typeof window === "undefined") return pkg ? renderOnServer(href) : { href, source: "client" };

    const active = activeReference(route);
    if (active) {
      await prepareSymbol(active, selected);
      return { href, source: "local", reference: active };
    }
    if (!pkg) return openDependency(href, route);
    if (!latest && !development) {
      const reference = await openPin(pkg, selected);
      await prepareSymbol(reference, selected);
      return { href, source: "local", reference };
    }

    const data = await extract(href);
    const reference = await hydrateReference(data.wire, downloadPack, decorate);
    await prepareSymbol(reference, selected);
    return { href, source: "local", data, reference };
  }

  // Only the browser stages a navigation. Hand its exact promise to the route
  // loader, including failures so the route error UI can render without a retry.
  let staged: { key: string; result: Promise<Loaded> } | undefined;
  function key(href: string) {
    const url = new URL(href, "https://docs.invalid");
    return url.pathname + "?" + url.searchParams;
  }
  function stageReference(href: string) {
    const targetHref = href.split(/[?#]/)[0] === "/" ? homeReference : href;
    const next = key(targetHref);
    if (staged?.key === next) return staged.result;
    const result = resolveReference(targetHref);
    staged = { key: next, result };
    return result;
  }
  function clearStage() {
    staged = undefined;
  }
  function loadReference(href: string) {
    if (typeof window !== "undefined" && staged?.key === key(href)) {
      const { result } = staged;
      clearStage();
      return result;
    }
    return resolveReference(href);
  }

  return { loadReference, stageReference, clearStage, warmSibling, local, downloadPack };
}

export type Loader = ReturnType<typeof createLoader>;
