import { Fragment, type ReactNode } from "react";
import type { ResolvedType, ResolvedTypeReference } from "@graindocs/crawler";
import { nodeText, type HrefFor, type LinkComponent } from "./content.js";
import { DefinitionLink } from "./preview.js";
import type { GrainRenderOptions } from "./index.js";

export type RenderContext = GrainRenderOptions & {
  Link: LinkComponent;
  hrefFor: HrefFor;
  isPublished: (id: string) => boolean;
};

export function tokenLink(
  text: ReactNode,
  target: Pick<ResolvedTypeReference, "symbol" | "reference">,
  { hrefFor, Link, isPublished }: RenderContext,
) {
  const href = hrefFor(target.reference);
  if (!href) return text;
  const anchor = <Link href={href}>{text}</Link>;
  const symbol = target.symbol;
  if (!symbol || !isPublished(symbol.id)) return <span className="grain-code-ref">{anchor}</span>;
  const intro = symbol.documentation.content?.[0];
  return (
    <DefinitionLink
      definition={{
        title: symbol.name,
        kind: symbol.kind,
        signature: symbol.signature.text,
        summary:
          intro?.kind === "paragraph"
            ? nodeText(intro)
            : symbol.documentation.summary,
      }}
    >
      {anchor}
    </DefinitionLink>
  );
}

export function linkedParts(type: ResolvedType, context: RenderContext) {
  return type.parts.map(({ text, targets }, i) => (
    <Fragment key={i}>
      {targets.length === 1 ? tokenLink(text, targets[0], context) : text}
    </Fragment>
  ));
}
