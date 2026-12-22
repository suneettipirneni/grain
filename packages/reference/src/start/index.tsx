import { createPage } from "./page";
import { createNavigation } from "./navigation";
import { createLoader, type LoaderOptions, type Loaded } from "./loader";
import type { ComponentType } from "react";
import type { ReferencePageProps } from "../../../../apps/registry-docs/components/reference-page";
export { useActiveRelease } from "./active";
export type { ServerResult, Loaded } from "./loader";
export { validateReferenceHref } from "./catalog";
import { redirect } from "@tanstack/react-router";
import { resolveLocation } from "../../../../apps/registry-docs/client/resolve";

// Resolve npm tags in the browser. Only the allowlisted latest routes use SSR.
export async function resolveRelease({ location }: { location: { href: string } }) {
  const href = await resolveLocation(new URL(location.href, "https://docs.invalid"));
  throw redirect({ href: href || "/", replace: true });
}

export const referenceSearch = {
  parseSearch: (search: string) => {
    const params = new URLSearchParams(search);
    return Object.fromEntries(
      [...new Set(params.keys())].map((k) => [
        k,
        params.getAll(k).length === 1 ? params.get(k) : params.getAll(k),
      ]),
    );
  },
  stringifySearch: (search: Record<string, unknown>) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(search))
      for (const part of Array.isArray(v) ? v : [v]) if (part != null) params.append(k, String(part));
    return params.size ? "?" + params : "";
  },
};

type RouteContext = { location: { href: string } };
export function createTanStackStartAdapter(
  options: LoaderOptions & { Page?: ComponentType<ReferencePageProps> },
) {
  const loader = createLoader(options);
  const { target, homeReference } = options.site;
  const routeOptions = {
    gcTime: 0,
    headers: ({ loaderData }: { loaderData?: Loaded }) => {
      const headers: Record<string, string> = { "Cache-Control": "private, no-store" };
      if (loaderData?.source === "stream") headers["X-Grain-Source"] = "STREAM";
      if (loaderData?.source === "server") {
        const { found, cache } = loaderData.data;
        if (found && cache !== "BYPASS") headers["X-Grain-Source"] = cache;
      }
      return headers;
    },
    head: ({ loaderData }: { loaderData?: Loaded }) => {
      const { id, selected } = target(loaderData?.href ?? "/");
      return {
        meta: [{ title: [selected.path.join("."), id?.name, "API Reference"].filter(Boolean).join(" · ") }],
      };
    },
    pendingMs: Infinity,

    loaderDeps: ({ search }: { search: Record<string, unknown> }) => search,
    loader: ({ location }: RouteContext) => loader.loadReference(location.href),
    ssr: ({ location }: RouteContext) => !!target(location.href).id,
    beforeLoad: (context: RouteContext) => {
      if (!target(context.location.href).id) return resolveRelease(context);
    },
  };
  const homeOptions = {
    ...routeOptions,
    loader: () => loader.loadReference(homeReference),
  };
  return {
    routeOptions,
    homeOptions,
    Page: createPage(options, loader),
    Navigation: createNavigation(options.site, loader),
  };
}
