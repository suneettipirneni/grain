import { querySymbol } from "./query";
import type { Symbol } from "@graindoc/model";
import { use } from "react";
import type { MemberListProps } from "../../../apps/registry-docs/components/member-parts";
import { symbolTree, canOverride, methodKey } from "@graindoc/crawler";
import { memberEntries } from "./member-origin";
import { memberSummary } from "./member-summary";

type MemberSource = Pick<MemberListProps, "owner" | "view">;

function useBaseMethods({ owner, view }: MemberSource, entries: readonly MemberEntry[]) {
  const methods = new Map<string, string>();
  const names = new Set(
    entries.flatMap((item) => (item.symbol && canOverride(item.symbol) ? [item.symbol.name] : [])),
  );
  if (!names.size) return methods;
  const root = symbolTree(view).get(owner.id);
  if (!root) return methods;
  for (const parent of root.bases((node) => (node.id === owner.id ? owner : use(querySymbol(view, node.id))))) {
    const candidates = parent.children.filter(
      ({ summary }) => canOverride(summary) && names.has(summary.name),
    );
    const pending = candidates.map((child) => querySymbol(view, child.id));
    for (const request of pending) {
      const method = use(request);
      if (method && !methods.has(methodKey(method))) methods.set(methodKey(method), parent.name);
    }
  }
  return methods;
}

export type MemberEntry = ReturnType<typeof memberEntries>[number];

function describeOrigin(
  entry: MemberEntry,
  symbol: Symbol | undefined,
  view: MemberListProps["view"],
  methods: Map<string, string>,
) {
  const { inherited, name } = entry;
  if (inherited) {
    const parent = inherited.target.path?.at(-2) ?? (symbol?.parent && view.summary(symbol.parent)?.name);
    return { badge: "Inherited", label: parent ? `Inherited from ${parent}.${name}` : "Inherited" };
  }
  if (!symbol || !canOverride(symbol)) return;
  const parent = methods.get(methodKey(symbol));
  if (parent) return { badge: "Overrides", label: `Overrides ${parent}.${name}` };
}

export function useMembers(
  props: MemberListProps,
  filter = "",
  fallback?: (name: string, version: string, path: string[]) => string | undefined,
) {
  const { view } = props;
  const entries = memberEntries(props);
  const query = filter.trim().toLowerCase();
  const visible = entries.filter((entry) => entry.name.toLowerCase().includes(query));
  const rows = useMemberRows(props, visible);
  if (fallback) {
    for (const row of rows) {
      if (row.symbol && !row.summary)
        row.summary = fallback(view.meta.id.name, view.meta.id.version, row.symbol.path);
    }
  }
  return { rows, total: entries.length };
}

/** The caller owns filtering, ordering and pagination. */
export function useMemberRows(source: MemberSource, visible: readonly MemberEntry[]) {
  const { view } = source;
  // Start every visible declaration before reading any suspending resource.
  const pending = visible.map((entry) => entry.symbol && querySymbol(view, entry.symbol.id));
  const methods = useBaseMethods(source, visible);
  const rows = [];
  for (const [index, entry] of visible.entries()) {
    const request = pending[index];
    const symbol = request && use(request);
    const signature = entry.inherited?.signature ?? symbol?.signature;
    const summary = symbol && memberSummary(symbol.documentation.summary || symbol.documentation.markdown);
    rows.push({
      symbol,
      name: entry.name,
      href: entry.destination,
      kind: entry.symbol?.kind ?? entry.inherited?.target.kind,
      overload: entry.symbol?.overload,
      signature: signature?.text?.trim().replace(/;$/, "") || entry.name,
      origin: describeOrigin(entry, symbol, view, methods),
      summary,
    });
  }
  return rows;
}

export type Member = ReturnType<typeof useMembers>["rows"][number];

export { memberSummary, memberEntries };
