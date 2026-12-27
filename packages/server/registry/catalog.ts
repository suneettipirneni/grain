import { packageReader, previewPageSize } from "@graindoc/client/helpers";
import type { Reader } from "@graindoc/client/database";
import { packageCoordinate, type Release } from "@graindoc/model";
import type { Pin } from "./paths";
import { npmTarget } from "../../../apps/registry-docs/client/npm/target";

export function pinRoute(pin: Pin) {
  return "/npm/" + pin.name + "/" + pin.version;
}

export function createReferenceCatalog({
  catalog,
  pins = catalog,
  home,
}: {
  catalog: readonly Pin[];
  pins?: readonly Pin[];
  home: Pin;
}) {
  const params = new URLSearchParams();
  if (home.path) params.set("symbol", home.path);
  if (home.kind) params.set("kind", home.kind);
  const homeReference = "/npm/" + home.name + (params.size ? "?" + params : "");

  function latestPackage(path: string) {
    if (path === "/") return home;
    return catalog.find((pin) => path === "/npm/" + pin.name || path === "/npm/" + pin.name + "/latest");
  }

  function pinnedPackage(path: string) {
    return pins.find((pin) => pinRoute(pin) === path);
  }

  function target(href: string) {
    const url = new URL(href, "https://docs.invalid");
    const latest = latestPackage(url.pathname);
    const pkg = latest ?? pinnedPackage(url.pathname);
    if (latest) {
      // npmTarget requires an exact version for parsing. The server resolves
      // this alias independently and sends the actual version in the snapshot.
      url.pathname = "/npm/" + latest.name + "/" + latest.version;
      const path = url.searchParams.getAll("symbol");
      if (path.length === 1 && path[0].includes(".")) {
        url.searchParams.delete("symbol");
        for (const part of path[0].split(".")) url.searchParams.append("symbol", part);
      }
    }
    // Conditions apply to the primary entry when the URL omits an explicit entry.
    if (pkg && url.searchParams.has("condition") && !url.searchParams.has("entry")) {
      url.searchParams.set("entry", pkg.entry);
    }
    const { id, selected } = npmTarget(url);
    if (selected.entryPoint && !url.searchParams.has("condition"))
      selected.entryPoint = { path: selected.entryPoint.path };
    if (pkg && !selected.entryPoint && pkg.entry !== ".") selected.entryPoint = { path: pkg.entry };
    const server =
      pkg &&
      (!selected.entryPoint || selected.entryPoint.path === pkg.entry) &&
      !selected.entryPoint?.conditions?.length;
    return { id, selected, latest: !!latest, pkg: server ? pkg : undefined };
  }

  function requireRelease(href: string) {
    const route = target(validateReferenceHref(href));
    if (!route.pkg) throw Error("Unknown release");
    return { ...route, pkg: route.pkg };
  }

  // Validate the catalog boundary before a lookup can trigger extraction.
  function open(
    db: Reader & { forRelease?: (coordinate: string) => Parameters<typeof packageReader>[0] },
    href: string,
    { minimumRelease }: { minimumRelease?: Release } = {},
  ) {
    const { pkg, selected, latest } = requireRelease(href);
    const id = { ecosystem: "npm", name: pkg.name, version: latest ? "latest" : pkg.version };
    const source = db.forRelease?.(packageCoordinate(id)) ?? db;
    const reader = packageReader(source, id, {
      entryPoint: selected.entryPoint ?? { path: pkg.entry },
      minimumRelease,
    });
    return {
      latest,
      getArticle: () => reader.getArticle(selected),
      getDeclaration: reader.getDeclaration,
      getPreviews: reader.getPreviews,
      getPackageIndex: packageReader(source, id, { minimumRelease }).getPackageIndex,
    };
  }
  return { catalog, pins, homeReference, latestPackage, pinnedPackage, target, requireRelease, open };
}

export type ReferenceCatalog = ReturnType<typeof createReferenceCatalog>;

export function validateReferenceHref(href: unknown) {
  if (typeof href !== "string" || href.length > 8192) throw Error("Invalid declaration");
  return href;
}

function declarationId(id: string) {
  if (typeof id !== "string" || !id || id.length > 2048) throw Error("Invalid declaration ID");
  return id;
}

export function validateDeclarationId({ href, id }: { href: string; id: string }) {
  return { href: validateReferenceHref(href), id: declarationId(id) };
}

export function validatePreview({ href, ids }: { href: string; ids: string[] }) {
  if (!Array.isArray(ids) || !ids.length || ids.length > previewPageSize) throw Error("Invalid preview size");
  return { href: validateReferenceHref(href), ids: ids.map(declarationId) };
}
