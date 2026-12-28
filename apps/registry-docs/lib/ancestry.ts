import type { Heritage, Symbol } from "@graindoc/model";
import type { ReferenceProps } from "./types.ts";

export function baseReference({ type }: Heritage) {
  // A type argument in Base<T> must never become the next ancestor.
  const prefix = type.text.match(/^for<[^>]+>\s+/)?.[0] ?? "";
  const start = new TextEncoder().encode(prefix).length;
  return type.references?.find(({ span }) => span?.[0] === start)?.reference;
}

export type Branch = { edge: Heritage; children?: Branch[] };
export type Ancestry = { negative?: boolean; receiver?: Heritage; parents: Branch[] };
type View = ReferenceProps["view"];

export async function loadAncestry(view: View, symbol: Symbol): Promise<Ancestry> {
  const rust = view.meta.language === "rust";
  const heritage = symbol.signature.heritage ?? [];
  const receiver =
    rust && symbol.kind === "implementation"
      ? heritage.find((edge) => edge.kind === "implementation-of")
      : undefined;
  const parents = heritage.filter((edge) => edge !== receiver);

  const negative = (symbol.extensions?.rust as { is_negative?: boolean } | undefined)?.is_negative;
  // Expand local declarations only. Always show direct edges, but keep
  // diamonds and cycles from recursively fetching the same symbol.
  const expanded = new Set([symbol.id]);
  async function branches(edges: Heritage[], depth: number): Promise<Branch[]> {
    return Promise.all(
      edges.map(async (edge) => {
        const reference = baseReference(edge);
        const id = reference?.target;
        let children;
        if (!negative && id && depth < 3 && !expanded.has(id) && expanded.size < 16) {
          expanded.add(id);
          const parent = await view.symbol(id);
          const next = parent?.signature.heritage?.filter((item) => {
            const target = baseReference(item)?.target;
            return !target || !expanded.has(target);
          });
          if (next?.length) children = await branches(next, depth + 1);
        }
        return { edge, children };
      }),
    );
  }
  return { negative, receiver, parents: await branches(parents, 1) };
}
