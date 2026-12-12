import { DocSection } from "./doc-section";
import type { Heritage, Symbol } from "@graindocs/model";
import type { ReferenceProps } from "../lib/types.ts";
import { KindIcon } from "./docs-controls";
import { TypeText } from "./signature-tables";

function baseReference({ type }: Heritage) {
  // A type argument in Base<T> must never become the next ancestor.
  const prefix = type.text.match(/^for<[^>]+>\s+/)?.[0] ?? "";
  const start = Buffer.byteLength(prefix);
  return type.references?.find(({ span }) => span?.[0] === start)?.reference;
}

export async function TypeAncestry({
  symbol,
  view,
  hrefFor,
}: ReferenceProps & { symbol: Symbol }) {
  const rust = view.meta.language === "rust";
  const heritage = symbol.signature.heritage ?? [];
  const receiver =
    rust && symbol.kind === "implementation"
      ? heritage.find((edge) => edge.kind === "implementation-of")
      : undefined;
  const parents = heritage.filter((edge) => edge !== receiver);
  if (!parents.length) return null;
  const negative = (
    symbol.extensions?.rust as { is_negative?: boolean } | undefined
  )?.is_negative;
  function label(kind: string) {
    if (rust && kind === "extends") return "requires";
    if (negative && kind === "implements") return "does not implement";
    return kind;
  }

  // Expand local declarations only. Always show direct edges, but keep
  // diamonds and cycles from recursively fetching the same symbol.
  const expanded = new Set([symbol.id]);
  async function branches(
    edges: Heritage[],
    depth: number,
  ): Promise<React.ReactNode> {
    const relation = edges.every((edge) => edge.kind === edges[0].kind)
      ? edges[0].kind
      : undefined;
    const rows = await Promise.all(
      edges.map(async (edge, index) => {
        const reference = baseReference(edge);
        const id = reference?.target;
        let children;
        if (
          !negative &&
          id &&
          depth < 3 &&
          !expanded.has(id) &&
          expanded.size < 16
        ) {
          expanded.add(id);
          const parent = await view.symbol(id);
          const next = parent?.signature.heritage?.filter((item) => {
            const target = baseReference(item)?.target;
            return !target || !expanded.has(target);
          });
          if (next?.length) children = await branches(next, depth + 1);
        }
        return (
          <li key={index}>
            <div className="ancestor">
              <KindIcon
                standalone
                kind={
                  reference?.kind ?? (id ? view.summary(id)?.kind : undefined)
                }
              />
              {!relation && (
                <span className="relation">{label(edge.kind)}</span>
              )}
              <TypeText type={edge.type} view={view} hrefFor={hrefFor} />
              {children}
            </div>
          </li>
        );
      }),
    );
    return (
      <>
        {relation && <span className="relation">{label(relation)}</span>}
        <ul>{rows}</ul>
      </>
    );
  }

  return (
    <DocSection
      className="signature-detail"
      id="type-ancestry"
      title={
        rust
          ? receiver
            ? "Trait implementation"
            : "Trait bounds"
          : "Type ancestry"
      }
    >
      <div className="ancestor ancestry-root">
        <KindIcon
          standalone
          kind={receiver ? baseReference(receiver)?.kind : symbol.kind}
        />
        {receiver ? (
          <TypeText type={receiver.type} view={view} hrefFor={hrefFor} />
        ) : (
          <code>{symbol.name}</code>
        )}
        {await branches(parents, 1)}
      </div>
    </DocSection>
  );
}
