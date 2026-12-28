"use client";

import { use, useCallback, useDeferredValue, useEffect, useRef, useState } from "react";
import { searchRegistry } from "../lib/search.ts";
import type { Registry } from "../lib/address.ts";
import type { PackageItem } from "../lib/types.ts";

type Page = { registry: Registry; query: string; items: PackageItem[] } & (
  | { status: "done" }
  | { status: "more"; offset: number }
  | { status: "failed"; offset: number }
);

type Search =
  | { status: "idle" | "done"; items: PackageItem[] }
  | { status: "loading"; items: PackageItem[]; previous: PackageItem[] }
  | { status: "more"; items: PackageItem[]; loadMore: () => void }
  | { status: "failed"; items: PackageItem[]; retry: () => void };

async function search(
  registry: Registry,
  query: string,
  signal: AbortSignal,
  offset: number,
  items: PackageItem[],
): Promise<Page> {
  try {
    const page = await searchRegistry(query, offset, registry, signal);
    const end = offset + page.received;
    const combined = new Map([...items, ...page.items].map(item => [item.name, item]));
    const result = { registry, query, items: [...combined.values()] };
    return page.received && end < page.total
      ? { ...result, status: "more", offset: end }
      : { ...result, status: "done" };
  } catch {
    return { registry, query, items, status: "failed", offset };
  }
}

// Keep the input interactive while React waits for the next page.
export function usePackageSearch(query: string, registry: Registry): Search {
  const controller = useRef<AbortController | null>(null);
  const [request, setRequest] = useState<Promise<Page> | null>(null);
  const deferred = useDeferredValue(request);
  const page = deferred && use(deferred);

  const load = useCallback((offset = 0, items: PackageItem[] = []) => {
    controller.current?.abort();
    controller.current = new AbortController();
    setRequest(search(registry, query, controller.current.signal, offset, items));
  }, [registry, query]);

  useEffect(() => {
    if (!query) {
      setRequest(null);
      return;
    }
    const timer = setTimeout(load, 220);
    return () => {
      clearTimeout(timer);
      controller.current?.abort();
    };
  }, [load, query]);

  if (!query) return { status: "idle", items: [] };
  if (page?.registry !== registry || page.query !== query)
    return { status: "loading", items: [], previous: page?.registry === registry ? page.items : [] };
  const { items } = page;
  if (request !== deferred) return { status: "loading", items, previous: [] };
  switch (page.status) {
    case "done": return { status: "done", items };
    case "more": return { status: "more", items, loadMore: () => load(page.offset, items) };
    case "failed": return { status: "failed", items, retry: () => load(page.offset, items) };
  }
}
