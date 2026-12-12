"use client";

import { createContext, createElement, use, useContext, useMemo } from "react";
import { navigationView, rootPath, symbolView } from "./hosted.mjs";

export { createGrainClient } from "@graindocs/client";
export { defineApiView, useApiView, usePreloadedApiQuery } from "./query.mjs";
export { createApiRenderer, loadApiQuery } from "./preload.mjs";

const ClientContext = createContext(null);

export function GrainProvider({ client, children }) {
  return createElement(ClientContext.Provider, { value: client }, children);
}

export function useGrainClient() {
  const client = useContext(ClientContext);
  if (!client) throw new Error("useGrainClient must be called inside a <GrainProvider>.");
  return client;
}

export function useApiPackages(client) {
  return use(client.packages());
}

/** Suspends on a declaration page index and reuses hydrated server artifacts. */
export function useApiRoute(client, id, path) {
  return use(client.openRoute(id, path));
}

export function useApiOverview(client, id) {
  return use(client.openOverview(id));
}

export function useApiNavigation(client, id, { path = rootPath, entryPoint, minimumRelease } = {}) {
  const pkg = use(client.openPackage(id));
  return useMemo(
    () => navigationView(pkg, { path, entryPoint, minimumRelease }),
    [pkg, path, entryPoint, minimumRelease],
  );
}

export function useApiSymbol(client, pkgId, id, hrefFor) {
  const pkg = client.openPackage(pkgId);
  const declaration = id === undefined ? undefined : client.symbol(pkgId, id);
  const opened = use(pkg);
  const symbol = declaration ? use(declaration) : undefined;
  return useMemo(() => symbolView(opened, symbol, hrefFor), [opened, symbol, hrefFor]);
}

export function useApiReference(client, origin, reference) {
  return reference ? use(client.resolve(origin, reference)) : undefined;
}
