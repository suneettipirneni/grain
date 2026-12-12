"use client";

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
