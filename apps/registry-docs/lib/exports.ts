import type { FragmentExport, FragmentPackage } from "@graindocs/crawler";
import type { SymbolSummary, EntryPoint } from "@graindocs/model";
import type { NavigationRow, RouteHref } from "./types.ts";
const groups: Record<string, readonly [plural: string, label: string, icon: string, tone: string]> = {
  struct: ["Structs", "Struct", "symbol-struct", "blue"],
  union: ["Unions", "Union", "symbol-structure", "blue"],
  implementation: ["Implementations", "Implementation", "type-hierarchy-sub", "blue"],
  trait: ["Traits", "Trait", "symbol-interface", "green"],
  "trait-alias": ["Trait aliases", "Trait alias", "symbol-interface", "green"],
  macro: ["Macros", "Macro", "symbol-snippet", "pink"],
  "procedural-macro": ["Procedural macros", "Procedural macro", "symbol-snippet", "pink"],
  "struct-field": ["Fields", "Field", "symbol-field", "green"],
  field: ["Fields", "Field", "symbol-field", "green"],
  "enum-member": ["Variants", "Enum member", "symbol-enum-member", "amber"],
  "associated-type": ["Associated types", "Associated type", "symbol-type-parameter", "blue"],
  "associated-constant": ["Associated constants", "Associated constant", "symbol-constant", "pink"],
  function: ["Functions", "Function", "symbol-function", "violet"],
  method: ["Methods", "Method", "symbol-method", "violet"],
  constructor: ["Constructors", "Constructor", "symbol-constructor", "violet"] as const,
  "call-signature": ["Call signatures", "Call signature", "symbol-method", "violet"],
  "index-signature": ["Index signatures", "Index signature", "symbol-key", "blue"],
  "type-alias": ["Types", "Type", "symbol-type-parameter", "blue"],
  interface: ["Interfaces", "Interface", "symbol-interface", "green"],
  class: ["Classes", "Class", "symbol-class", "amber"],
  enum: ["Enums", "Enum", "symbol-enum", "amber"],
  namespace: ["Namespaces", "Namespace", "symbol-namespace", "pink"],
  variable: ["Variables", "Variable", "symbol-variable", "blue"],
  constant: ["Constants", "Constant", "symbol-constant", "blue"],
  static: ["Statics", "Static", "symbol-variable", "blue"],
  property: ["Properties", "Property", "symbol-property", "green"],
  getter: ["Getters", "Getter", "symbol-property", "green"],
  setter: ["Setters", "Setter", "symbol-property", "green"],
  module: ["Modules", "Module", "symbol-module", "pink"],
  "external-crate": ["External crates", "External crate", "symbol-package", "pink"],
  "external-type": ["External types", "External type", "symbol-reference", "blue"],
  primitive: ["Primitives", "Primitive", "symbol-keyword", "blue"],
  "lifetime-parameter": ["Lifetimes", "Lifetime", "symbol-parameter", "amber"],
  "const-parameter": ["Const parameters", "Const parameter", "symbol-constant", "blue"],
  "type-parameter": ["Type parameters", "Type parameter", "symbol-type-parameter", "blue"],
};
export function kindInfo(kind?: string) {
  const [plural, label, icon, tone] =
    kind && Object.hasOwn(groups, kind)
      ? groups[kind]
      : ["Other exports", kind?.replaceAll("-", " ") || "Re-export", "symbol-reference", "neutral"];
  return { plural, label, icon, tone };
}
export function sortGroups(a: string, b: string) {
  const order = Object.values(groups).map((group) => group[0]);
  return (order.indexOf(a) < 0 ? 99 : order.indexOf(a)) - (order.indexOf(b) < 0 ? 99 : order.indexOf(b));
}
// TypeScript's export assignment is a routing segment, not an identifier.
export function publicPath(path: string[], name?: string) {
  if (path[0] !== "export=") return path;
  if (path.length > 1) return path.slice(1);
  return [name && name !== "export=" && !name.includes("/") ? name : "Module export"];
}
export function rootExports(view: FragmentPackage, entryPoint?: EntryPoint) {
  const entries = view.children([], { entryPoint });
  const nested = entries.some(
    (item) => item.export.path[0] === "export=" && item.symbol?.kind === "namespace",
  )
    ? view.children(["export="], { entryPoint })
    : [];
  if (!nested.length) return entries;
  return [
    ...entries.filter((item) => item.export.path[0] !== "export=" || item.symbol?.kind !== "namespace"),
    ...nested,
  ];
}

// An overload picker on the declaration page keeps the sidebar compact.
// Never merge different kinds or unrelated declarations sharing an export name.
export function navigationItems(
  entries: FragmentExport[],
  href: RouteHref,
  summary?: SymbolSummary,
  path: string[] = [],
) {
  const items = new Map<string, NavigationRow>();
  for (const item of entries) {
    const { symbol } = item;
    const kind = symbol?.kind;
    const key = JSON.stringify([
      item.export.path,
      kind,
      symbol?.overload ? null : (symbol?.id ?? item.export.target),
    ]);
    const active = summary && summary.id === symbol?.id ? "page" : undefined;
    const existing = items.get(key);
    if (existing) {
      existing.active ||= active;
      if (active) existing.href = href(item) ?? existing.href;
      continue;
    }
    const destination = href(item);
    if (destination)
      items.set(key, {
        label: publicPath(item.export.path, symbol?.name).join("."),
        kind,
        href: destination,
        active,
      });
  }
  const rows = Array.from(items.values());
  if (path.length > 1 && !rows.some((row) => row.active)) {
    const parent = rows.find(
      (row) =>
        row.label === path[0] &&
        ["class", "namespace", "interface", "enum", "module"].includes(row.kind ?? ""),
    );
    if (parent) parent.active = "location";
  }
  return rows;
}

// Keep each destination prefix only once, including cross-package re-exports.
// Any URL that cannot round-trip exactly stays verbatim (e.g. overload IDs).
type PackedRow = [string, string | null, (string | number)?, NavigationRow["active"]?];
export type PackedNavigation = { prefixes: string[]; rows: PackedRow[] };

function symbolPrefix(overview: string) {
  return overview + (overview.includes("?") ? "&" : "?") + "symbol=";
}

export function packNavigation(rows: NavigationRow[], overview: string): PackedNavigation {
  const prefixes = new Map([[symbolPrefix(overview), 0]]);
  const packed = rows.map(({ label, kind, href, active }) => {
    const row: PackedRow = [label, kind ?? null];
    let target: number | string = href;
    if (href.endsWith(label)) {
      const prefix = href.slice(0, href.length - label.length);
      if (prefix.endsWith("symbol=")) {
        if (!prefixes.has(prefix)) prefixes.set(prefix, prefixes.size);
        target = prefixes.get(prefix)!;
      }
    }
    if (target !== 0 || active) row.push(target);
    if (active) row.push(active);
    return row;
  });
  return { prefixes: [...prefixes.keys()], rows: packed };
}

export function unpackNavigation({ rows, prefixes }: PackedNavigation): NavigationRow[] {
  return rows.map(([label, kind, target = 0, active]) => ({
    label,
    kind: kind ?? undefined,
    href: typeof target === "number" ? prefixes[target] + label : target,
    active,
  }));
}

// Many packages repeat import and require conditions on every subpath.
export type EntryTable = { paths: [string, ...number[]][]; variants: string[][] };

export function packEntries(points: EntryPoint[]): EntryTable {
  const variants: string[][] = [];
  const keys = new Map<string, number>();
  const paths: EntryTable["paths"] = [];
  for (const point of points) {
    const conditions = point.conditions ?? [];
    const key = JSON.stringify(conditions);
    if (!keys.has(key)) {
      keys.set(key, variants.length);
      variants.push(conditions);
    }
    const index = keys.get(key)!;
    const last = paths.at(-1);
    if (last && last[0] === point.path) last.push(index);
    else paths.push([point.path, index]);
  }
  return { paths, variants };
}

export function unpackEntries({ paths, variants }: EntryTable): EntryPoint[] {
  return paths.flatMap(([path, ...indices]) =>
    indices.map((index) => ({ path, conditions: variants[index] })),
  );
}
