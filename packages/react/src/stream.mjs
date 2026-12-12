import * as React from "react";
import { createElement, Fragment, Suspense, use } from "react";
import { symbolView } from "./hosted.mjs";

export { createApiRenderer, loadApiQuery } from "./preload.mjs";

// Older React 19 builds can still stream with ordinary Suspense. Keep the
// transition name automatic so multiple independent streams can reveal at once.
const ViewTransition = Reflect.get(React, "ViewTransition");

export function ApiBoundary({ transition, fallback, children }) {
  if (!transition || !ViewTransition) {
    return createElement(Suspense, { fallback: fallback ?? null }, children);
  }
  // Transition the swapped content only. A transition around Suspense would
  // also capture every nested boundary as it finishes streaming.
  const style = transition === true ? "grain-reveal" : transition;
  const placeholder = fallback == null ? null
    : createElement(ViewTransition, { default: "none", exit: style }, fallback);
  return createElement(Suspense, { fallback: placeholder },
    createElement(ViewTransition, { default: "none", enter: style }, children));
}

// Keep the shell and each slot independent, even when rendering on the server.
// The query owns the promises so React retries never restart a request.
export function ApiStream({ query, navigation, navigationFallback, fallback, hrefFor, transition, children }) {
  return createElement(Fragment, null,
    navigation && createElement(Suspense, { fallback: navigationFallback ?? null },
      createElement(Navigation, { query, navigation })),
    createElement(ApiBoundary, { fallback, transition },
      createElement(Declaration, { query, hrefFor, children })),
  );
}

function Navigation({ query, navigation }) {
  return navigation(use(query.data).navigation);
}

function Declaration({ query, hrefFor, children }) {
  const [pkg, symbol] = query.symbol ? use(query.symbol.data) : [];
  const renderer = query.renderer ? use(query.renderer) : undefined;
  return children(symbolView(pkg, symbol, hrefFor), renderer);
}
