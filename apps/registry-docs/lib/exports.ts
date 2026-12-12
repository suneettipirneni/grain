import type { FragmentExport, FragmentPackage } from "@graindocs/crawler";
import type { SymbolSummary, EntryPoint } from "@graindocs/model";
import type { NavigationRow, RouteHref } from "./types.ts";
const groups: Record<string, string[]> = {
  struct: ["Structs", "Struct", "S", "blue"],
  implementation: ["Implementations", "Implementation", "I", "blue"],
  trait: ["Traits", "Trait", "T", "green"],
  macro: ["Macros", "Macro", "!", "pink"],
  "struct-field": ["Fields", "Field", "F", "green"],
  field: ["Fields", "Field", "F", "green"],
  "enum-member": ["Variants", "Enum member", "E", "amber"],
  "associated-type": ["Associated types", "Associated type", "T", "blue"],
  "associated-constant": ["Associated constants", "Associated constant", "K", "pink"],
  function: ["Functions", "Function", "ƒ", "violet"],
  method: ["Methods", "Method", "ƒ", "violet"],
  "type-alias": ["Types", "Type", "T", "blue"],
  interface: ["Interfaces", "Interface", "I", "green"],
  class: ["Classes", "Class", "C", "amber"],
  enum: ["Enums", "Enum", "E", "amber"],
  namespace: ["Namespaces", "Namespace", "N", "pink"],
  variable: ["Variables", "Variable", "V", "blue"],
  constant: ["Constants", "Constant", "K", "blue"],
  property: ["Properties", "Property", "P", "green"],
  module: ["Modules", "Module", "M", "pink"],
  "lifetime-parameter": ["Lifetimes", "Lifetime", "′", "amber"],
  "const-parameter": ["Const parameters", "Const parameter", "C", "blue"],
  "type-parameter": ["Type parameters", "Type parameter", "T", "blue"],
};
export function kindInfo(kind?: string) {
  const [plural, label, glyph, tone] =
    kind && Object.hasOwn(groups, kind)
      ? groups[kind]
      : ["Other exports", kind?.replaceAll("-", " ") || "Re-export", "↗", "neutral"];
  return { plural, label, glyph, tone };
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
      items.set(key, { label: publicPath(item.export.path, symbol?.name).join("."), kind, href: destination, active });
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
