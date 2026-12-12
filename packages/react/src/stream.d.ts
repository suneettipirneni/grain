import type { ReactNode } from "react";
import type { ApiNavigation, ApiSymbolView, HrefFor, PreloadedApiQuery } from "./index.js";

export { createApiRenderer, loadApiQuery } from "./preload.js";

interface BoundaryOptions {
  fallback?: ReactNode;
  /** Opt in to the grain-reveal class or supply a custom transition class on React 19.3+. */
  transition?: boolean | string;
}

export function ApiBoundary(props: BoundaryOptions & { children: ReactNode }): ReactNode;

/** React 19. Render the two slots in separate Suspense boundaries. */
export function ApiStream<T = undefined>(props: BoundaryOptions & {
  query: PreloadedApiQuery<T>;
  navigation?: (navigation: ApiNavigation) => ReactNode;
  navigationFallback?: ReactNode;
  hrefFor?: HrefFor;
  children: (view: ApiSymbolView | undefined, renderer: T) => ReactNode;
}): ReactNode;
