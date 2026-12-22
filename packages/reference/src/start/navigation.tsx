import { ActiveRelease, PublishRelease } from "./active";
import type { Release } from "../../../../apps/registry-docs/lib/types";
import { useRouter } from "@tanstack/react-router";
import { PendingTarget } from "../../../../apps/registry-docs/components/docs-link";
import { useEffect, useState, type ReactNode } from "react";
import type { Loader } from "./loader";
import type { ReferenceCatalog } from "./catalog";

type Location = { href: string; pathname: string; search: string };
export function createNavigation({ target }: ReferenceCatalog, { stageReference, clearStage }: Loader) {
  // Keep the current article and URL together until the next loader can reuse
  // its prepared data. Back and Forward always follow the browser immediately.
  return function ReferenceNavigation({ children }: { children: ReactNode }) {
    const [release, setRelease] = useState<Release>();
    const router = useRouter();
    const [waiting, setWaiting] = useState<string>();
    useEffect(() => {
      let generation = 0;
      const stop = router.history.block({
        enableBeforeUnload: false,
        async blockerFn({
          action,
          nextLocation: next,
          currentLocation: current,
        }: {
          action: string;
          nextLocation: Location;
          currentLocation: Location;
        }) {
          const ticket = ++generation;
          setWaiting(undefined);
          if (
            (action !== "PUSH" && action !== "REPLACE") ||
            (next.pathname === current.pathname && next.search === current.search) ||
            (next.pathname !== "/" && !target(next.href).id)
          ) {
            clearStage();
            return false;
          }
          const delay = setTimeout(() => {
            if (ticket === generation) setWaiting(next.href);
          }, 150);
          try {
            // The route loader owns error rendering, including a rejected stage.
            await stageReference(next.href).catch(() => undefined);
            return ticket !== generation;
          } finally {
            clearTimeout(delay);
            if (ticket === generation) setWaiting(undefined);
          }
        },
      });
      return () => {
        generation++;
        stop();
        clearStage();
      };
    }, [router]);
    return (
      <PendingTarget.Provider value={waiting}>
        <ActiveRelease.Provider value={release}>
          <PublishRelease.Provider value={setRelease}>{children}</PublishRelease.Provider>
        </ActiveRelease.Provider>
        {waiting && (
          <div role="status" className="navigation-progress">
            <span className="visually-hidden">Loading reference</span>
          </div>
        )}
      </PendingTarget.Provider>
    );
  };
}
