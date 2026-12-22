import { createContext, useContext } from "react";
import type { Release } from "../../../../apps/registry-docs/lib/types";

export const ActiveRelease = createContext<Release | undefined>(undefined);
export const PublishRelease = createContext<(release?: Release) => void>(() => {});

/** Access the current reference from a search box or other navigation control. */
export function useActiveRelease(name?: string) {
  const release = useContext(ActiveRelease);
  return !name || release?.id.name === name ? release : undefined;
}
