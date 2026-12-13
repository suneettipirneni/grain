"use client";

import { catalogPackage, catalogPath } from "@graindocs/client/catalog";
import { useMemo } from "react";
import { createCrawler } from "@graindocs/crawler";
import { resolveDocumentation } from "./documentation.mjs";
import { resolveSignature, resolveType, resolveSymbol } from "./symbol.mjs";

const rootPath = [];

/** Build one crawler per model. Share it between pages and panels. */
export function useGrain(model) {
  return useMemo(() => createCrawler(model), [model]);
}

export function useApiNavigation(crawler, id, { path = rootPath, entryPoint, minimumRelease } = {}) {
  return useMemo(() => {
    const options = { entryPoint, minimumRelease };
    return {
      package: crawler.package(id),
      entryPoints: crawler.entryPoints(id, options),
      matches: crawler.lookup(id, path, options),
      children: crawler.children(id, path, options),
    };
  }, [crawler, id, path, entryPoint, minimumRelease]);
}

export function useApiLookup(crawler, id, path, { entryPoint, minimumRelease, kind, overload, hrefFor } = {}) {
  return useMemo(() => {
    if (!crawler.package(id)) return { status: "missing-package" };
    const matches = new Map();
    for (const entry of crawler.lookup(id, path, { entryPoint, minimumRelease })) {
      const { symbol } = entry;
      if (!symbol || (kind !== undefined && kind !== symbol.kind)) continue;
      if (overload !== undefined && overload !== symbol.overload) continue;
      matches.set(symbol.id, entry);
    }
    if (!matches.size) return { status: "missing-export" };
    if (matches.size > 1) return { status: "ambiguous", matches: [...matches.values()] };
    const [target] = matches.keys();
    return { status: "found", view: resolveSymbol(crawler, target, hrefFor) };
  }, [crawler, id, path, entryPoint, minimumRelease, kind, overload, hrefFor]);
}

export function useApiDeclaration(crawler, id, path, options) {
  return useApiLookup(crawler, id, path, options).view;
}

export function useApiSymbol(crawler, id, hrefFor) {
  return useMemo(() => resolveSymbol(crawler, id, hrefFor), [crawler, id, hrefFor]);
}

export function useApiSignature(crawler, signature, hrefFor) {
  return useMemo(() => signature && resolveSignature(crawler, signature, hrefFor), [crawler, signature, hrefFor]);
}

export function useApiType(crawler, expression, hrefFor) {
  return useMemo(() => expression && resolveType(crawler, expression, hrefFor), [crawler, expression, hrefFor]);
}

export function useApiDocumentation(crawler, documentation, hrefFor) {
  return useMemo(() => documentation && resolveDocumentation(crawler, documentation, hrefFor), [
    crawler, documentation, hrefFor,
  ]);
}

export function createApiHooks(catalog) {
  const id = name => catalogPackage(catalog, name);
  return {
    useApiNavigation: (crawler, name, options) => useApiNavigation(crawler, id(name), {
      ...options, path: options?.path === undefined ? undefined : catalogPath(options.path),
    }),
    useApiDeclaration: (crawler, name, path, options) => useApiDeclaration(crawler, id(name), catalogPath(path), options),
    useApiLookup: (crawler, name, path, options) => useApiLookup(crawler, id(name), catalogPath(path), options),
  };
}
