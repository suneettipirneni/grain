import { DocsLink } from "./docs-link";
import type { Symbol } from "@graindocs/model";
import type { PendingSymbol, Dependency, HrefFor } from "../lib/types.ts";
import { KindIcon } from "./docs-controls";
import { TypeLink } from "./type-link";
import type { FragmentPackage } from "@graindocs/crawler";
import { Suspense } from "react";
import { ArrowUpRight } from "lucide-react";
import { packageHref } from "../lib/address.ts";
import { Identifier } from "./identifier";
import { ReferenceTypesSkeleton } from "./reference-skeleton";

export function ReferenceContext({
  declaration,
  dependencies,
  hrefFor,
  view,
}: {
  view: FragmentPackage;
  declaration?: PendingSymbol;
  dependencies: Dependency[];
  hrefFor: HrefFor;
}) {
  if (!declaration && !dependencies.length) return null;
  return (
    <>
      {declaration ? (
        <Suspense fallback={<ReferenceTypesSkeleton />}>
          <ReferencedTypes
            view={view}
            declaration={declaration}
            hrefFor={hrefFor}
          />
        </Suspense>
      ) : null}
      {dependencies.length ? (
        <section>
          <h2 className="rail-title">
            {view.meta.language === "python"
              ? "Declared dependencies"
              : "Dependencies"}
          </h2>
          <ul className="context-list">
            {dependencies.map((edge) => (
              <li key={`${edge.alias}@${edge.to.version}`}>
                <DocsLink href={packageHref(edge.to)}>
                  <span>
                    <code>{edge.alias}</code>
                    {edge.to.version === "latest" ? null : (
                      <small>{edge.to.version}</small>
                    )}
                  </span>
                  <ArrowUpRight aria-hidden="true" />
                </DocsLink>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

async function ReferencedTypes({
  declaration,
  hrefFor,
  view,
}: {
  view: FragmentPackage;
  declaration: PendingSymbol;
  hrefFor: HrefFor;
}) {
  const types = referencedTypes(await declaration, hrefFor, view);
  if (!types.length) return null;
  return (
    <section>
      <h2 className="rail-title">Referenced types</h2>
      <ul className="context-list">
        {types.map((type) => (
          <li key={type.href}>
            <TypeLink href={type.href}>
              <KindIcon kind={type.kind} />
              <span>
                <code>
                  <Identifier text={type.spelling} />
                </code>
                {type.package ? <small>{type.package}</small> : null}
              </span>
            </TypeLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

function referencedTypes(
  declaration: Symbol | undefined,
  hrefFor: HrefFor,
  view: FragmentPackage,
) {
  const types = new Map<
    string,
    { href: string; spelling: string; package?: string; kind?: string }
  >();
  for (const link of declaration?.signature.excerpt_references ?? []) {
    const href = hrefFor(link.reference);
    if (!href || types.has(href)) continue;
    const pkg = link.reference.package;
    types.set(href, {
      href,
      kind: link.reference.target
        ? view.summary(link.reference.target)?.kind
        : undefined,
      spelling: link.spelling,
      package: pkg?.name,
    });
  }
  return [...types.values()];
}
