import { fetchPublished } from "../publication";
import { openPack } from "../pack";
import type { Reference } from "../release";
import { packUrl } from "../paths";
import type { ReferenceCatalog } from "./catalog";

export function createLocalCache({ catalog }: ReferenceCatalog) {
  // One active browser pack. Never store request data in the Worker isolate.
  const local: { current?: { name: string; reference: Reference } } = {};
  let pending: { key: string; promise: Promise<ReturnType<typeof openPack>> } | undefined;
  function downloadPack(name: string, key: string, publishing = false) {
    if (typeof window === "undefined") throw Error("Missing server declaration block");
    if (pending?.key === key) return pending.promise;
    const promise = fetchPublished(packUrl(name, key), publishing).then(async (response) => {
      if (!response.ok) throw Error("Package download unavailable");
      return openPack(new Uint8Array(await response.arrayBuffer()));
    });
    pending = { key, promise };
    promise.catch(() => {
      if (pending?.promise === promise) pending = undefined;
    });
    return promise;
  }

  // A recent latest result can satisfy an exact link. A pinned release alone
  // cannot tell us whether npm's latest tag still points to that version.
  function activeReference({ id, selected, latest }: ReturnType<ReferenceCatalog["target"]>) {
    const current = local.current;
    if (!current || !id || current.name !== id.name) return;
    if (selected.entryPoint?.conditions?.length) return;
    const primary = catalog.find((pkg) => pkg.name === id.name);
    if ((selected.entryPoint?.path ?? ".") !== primary?.entry) return;

    const { reference } = current;
    const matches = latest
      ? (reference.latestUntil ?? 0) > Date.now()
      : reference.release.id.version === id.version;
    return matches ? reference : undefined;
  }
  return { local, downloadPack, activeReference };
}
export type LocalCache = ReturnType<typeof createLocalCache>;
