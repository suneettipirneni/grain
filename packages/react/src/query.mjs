"use client";

import { use, useMemo } from "react";
import { symbolView } from "./hosted.mjs";

export function usePreloadedApiQuery(query) {
  return use(query.data);
}

export function defineApiView(select) {
  return { select };
}

export function useApiView(view, reference, hrefFor) {
  const record = reference ? use(reference.data) : undefined;
  return useMemo(() => {
    const [pkg, symbol] = record ?? [];
    const resolved = symbolView(pkg, symbol, hrefFor);
    return resolved === undefined ? undefined : view.select(resolved);
  }, [view, record, hrefFor]);
}
