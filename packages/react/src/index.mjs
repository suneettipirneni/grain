"use client";

import { use, useMemo } from "react";
import { catalogPackage, catalogPath } from "@graindocs/client/catalog";
import { navigationView, rootPath, symbolView } from "./hosted.mjs";
import { lookupDeclaration } from "./lookup.mjs";
import { useReader } from "./provider.mjs";

export { bindCatalog, createGrainClient } from "@graindocs/client";
export { GrainProvider, useGrainClient } from "./provider.mjs";
export { defineApiView, useApiView, usePreloadedApiQuery } from "./query.mjs";
export { createApiRenderer, loadApiQuery } from "./preload.mjs";

export function useApiPackages(...args) {
  const [client] = useReader(args);
  return use(client.packages());
}

export function useApiPackage(...args) {
  const [client, id] = useReader(args);
  return use(client.openPackage(id));
}

export function useApiRoute(...args) {
  const [client, id, path] = useReader(args);
  return use(client.openRoute(id, path));
}

export function useApiOverview(...args) {
  const [client, id] = useReader(args);
  return use(client.openOverview(id));
}

export function useApiNavigation(...args) {
  const [client, id, { path = rootPath, entryPoint, minimumRelease } = {}] = useReader(args);
  const pkg = use(client.openPackage(id));
  return useMemo(
    () => navigationView(pkg, { path, entryPoint, minimumRelease }),
    [pkg, path, entryPoint, minimumRelease],
  );
}

export function useApiLookup(...args) {
  const [client, id, path, options] = useReader(args);
  const result = use(lookupDeclaration(client, id, path, options));
  const hrefFor = options?.hrefFor;
  return useMemo(() => {
    if (result.status !== "found") return result;
    const { package: pkg, symbol } = result.declaration;
    return { status: "found", view: symbolView(pkg, symbol, hrefFor) };
  }, [result, hrefFor]);
}

export function useApiDeclaration(...args) {
  return useApiLookup(...args).view;
}

export function useApiSymbol(...args) {
  const [client, pkgId, id, hrefFor] = useReader(args);
  const opened = id === undefined ? undefined : use(client.openPackage(pkgId));
  const symbol = opened ? use(client.symbol(pkgId, id)) : undefined;
  return useMemo(() => symbolView(opened, symbol, hrefFor), [opened, symbol, hrefFor]);
}

export function useApiReference(...args) {
  const [client, origin, reference] = useReader(args);
  return reference ? use(client.resolve(origin, reference)) : undefined;
}

export function useApiReferenceSummaries(...args) {
  const [client, origin, reference, options] = useReader(args);
  return use(client.resolveSummaries(origin, reference, options));
}

// Resolve names before invoking the normal readers. The underlying hooks
// retain ownership of context selection, subscriptions and Suspense reads.
export function createApiHooks(catalog, client) {
  const prefix = client ? [client] : [];
  const id = name => catalogPackage(catalog, name);
  return {
    useApiPackage: name => useApiPackage(...prefix, id(name)),
    useApiOverview: name => useApiOverview(...prefix, id(name)),
    useApiRoute: (name, path) => useApiRoute(...prefix, id(name), catalogPath(path)),
    useApiNavigation: (name, options) => useApiNavigation(...prefix, id(name), {
      ...options, path: options?.path === undefined ? undefined : catalogPath(options.path),
    }),
    useApiDeclaration: (name, path, options) => useApiDeclaration(...prefix, id(name), catalogPath(path), options),
    useApiLookup: (name, path, options) => useApiLookup(...prefix, id(name), catalogPath(path), options),
  };
}
