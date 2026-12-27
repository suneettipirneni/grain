"use client";

import { Component, createContext, createElement, Fragment, Suspense, useContext, useMemo, useSyncExternalStore } from "react";
import { createGrainClient } from "@graindoc/client";

const ClientContext = createContext(null);
const noop = () => () => {};
const browser = () => true;
const server = () => false;

export function GrainProvider({ client, baseUrl, fetch, initialState, fallback, errorFallback, children }) {
  // Relative URLs have no origin at build time. Keep server output and the
  // first hydration pass identical, even for a statically exported reader.
  const mounted = useSyncExternalStore(noop, browser, server);
  const url = baseUrl?.toString();
  const defer = !client && !mounted && !URL.canParse(url);
  const shared = useMemo(() => {
    if (client) return client;
    if (!url) throw new Error("GrainProvider needs a client or baseUrl.");
    if (!defer) return createGrainClient(url, { fetch, initialState });
  }, [client, url, defer, fetch, initialState]);
  if (!shared) return createElement(Fragment, null, fallback);

  // A provider-owned client must commit above the first suspension. Otherwise
  // React can discard its memo and start the same request on every retry.
  let content = !client || fallback !== undefined
    ? createElement(Suspense, { fallback: fallback ?? null }, children)
    : children;
  if (errorFallback) {
    content = createElement(ReaderErrorBoundary, { client: shared, errorFallback }, content);
  }
  return createElement(ClientContext.Provider, { value: shared }, content);
}

class ReaderErrorBoundary extends Component {
  state = { client: this.props.client, status: "ready" };

  static getDerivedStateFromProps({ client }, state) {
    return client === state.client ? null : { client, status: "ready", error: undefined };
  }

  static getDerivedStateFromError(error) {
    return { status: "failed", error };
  }

  retry = () => {
    this.props.client.refresh();
    this.setState({ status: "ready", error: undefined });
  };

  render() {
    return this.state.status === "failed"
      ? this.props.errorFallback({ error: this.state.error, retry: this.retry })
      : this.props.children;
  }
}

export function useGrainClient() {
  const client = useContext(ClientContext);
  if (!client) throw new Error("useGrainClient must be called inside a <GrainProvider>.");
  return client;
}

const zero = () => 0;

// Keep the same hook order when switching between explicit and shared clients.
// Older clients without refresh notifications still support the original reads.
export function useReader(args) {
  const shared = useContext(ClientContext);
  const explicit = typeof args[0]?.openPackage === "function";
  const client = explicit ? args[0] : shared;
  if (!client) throw new Error("Wrap this component in a <GrainProvider> or pass a Grain client as the first argument.");
  useSyncExternalStore(client.subscribe ?? noop, client.getRevision ?? zero, client.getRevision ?? zero);
  return explicit ? args : [client, ...args];
}
