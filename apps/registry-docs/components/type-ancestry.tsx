import { use, useContext } from "react";
import { ReferenceOptions } from "./reference-options";
import { baseReference, loadAncestry, type Ancestry, type Branch } from "../lib/ancestry.ts";
import { DocSection } from "../../../packages/docs-ui/src/index";
import type { Symbol } from "@graindoc/model";
import type { ReferenceProps } from "../lib/types.ts";
import { KindIcon } from "./docs-controls";
import { TypeText } from "./signature-tables";

type View = ReferenceProps["view"];
// AQL rows and the renderer can wrap the same declaration in different objects.
// The ID is stable within one package view.
type Tree = { promise: Promise<Ancestry>; value?: Ancestry };
const trees = new WeakMap<View, Map<string, Tree>>();
export function prepareAncestry(view: View, symbol: Symbol) {
  let bySymbol = trees.get(view);
  if (!bySymbol) {
    bySymbol = new Map();
    trees.set(view, bySymbol);
  }
  const cached = bySymbol.get(symbol.id);
  if (cached) return cached;
  const tree: Tree = { promise: loadAncestry(view, symbol) };
  bySymbol.set(symbol.id, tree);
  tree.promise.then(
    (value) => {
      tree.value = value;
    },
    () => bySymbol.delete(symbol.id),
  );
  return tree;
}

function useAncestry(view: View, symbol: Symbol) {
  const { registry } = useContext(ReferenceOptions);
  if (registry) return registry.ancestry;
  if (!symbol.signature.heritage?.length) return;
  const tree = prepareAncestry(view, symbol);
  return tree.value ?? use(tree.promise);
}

export function TypeAncestry({ symbol, view, hrefFor }: ReferenceProps & { symbol: Symbol }) {
  const ancestry = useAncestry(view, symbol);
  if (!ancestry?.parents.length) return null;
  const { negative, receiver, parents } = ancestry;
  const rust = view.meta.language === "rust";
  function label(kind: string) {
    if (rust && kind === "extends") return "requires";
    if (negative && kind === "implements") return "does not implement";
    return kind;
  }

  function branches(edges: Branch[]): React.ReactNode {
    const relation = edges.every(({ edge }) => edge.kind === edges[0].edge.kind)
      ? edges[0].edge.kind
      : undefined;
    const rows = edges.map(({ edge, children }, index) => {
      const reference = baseReference(edge);
      const id = reference?.target;
      return (
        <li key={index}>
          <div className="ancestor">
            <KindIcon standalone kind={reference?.kind ?? (id ? view.summary(id)?.kind : undefined)} />
            {!relation && <span className="relation">{label(edge.kind)}</span>}
            <TypeText type={edge.type} view={view} hrefFor={hrefFor} />
            {children && branches(children)}
          </div>
        </li>
      );
    });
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
      title={rust ? (receiver ? "Trait implementation" : "Trait bounds") : "Type ancestry"}
    >
      <div className="ancestor ancestry-root">
        <KindIcon standalone kind={receiver ? baseReference(receiver)?.kind : symbol.kind} />
        {receiver ? (
          <TypeText type={receiver.type} view={view} hrefFor={hrefFor} />
        ) : (
          <code>{symbol.name}</code>
        )}
        {branches(parents)}
      </div>
    </DocSection>
  );
}
