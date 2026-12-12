import { implementationTitle } from "../lib/implementations.ts";
import { TypeViews } from "./type-views";
import { PendingSelection } from "./docs-controls";
import { DocsLink } from "./docs-link";
import type { FragmentExport } from "@graindocs/crawler";
import type { Symbol } from "@graindocs/model";
import type { ReferenceProps, RouteHref } from "../lib/types.ts";
import { Suspense } from "react";
import { Tag } from "lucide-react";
import { signatureDocs } from "../lib/signature-docs.ts";
import { CodeBlock } from "./code-block";
import { DocumentContent, Documentation } from "./documentation";
import { RustParameters } from "./rust-parameters";
import { TypeAncestry } from "./type-ancestry";
import { SignatureTables } from "./signature-tables";
import { EventsTable, InheritedTable } from "./member-tables";
import { Identifier } from "./identifier";
import { SignatureSkeleton } from "./reference-skeleton";

export function Declaration({
  symbol,
  view,
  hrefFor,
  variants,
  href,
}: ReferenceProps & { symbol: Symbol; variants: FragmentExport[]; href: RouteHref }) {
  const { signature } = symbol;
  const declaration = view.resolveSignature(signature);
  const docs = signatureDocs(symbol.documentation, signature);
  const callable = symbol.kind === "function" || symbol.kind === "method";
  const content = docs.documentation.content ?? [];
  const meta = content.filter(
    (node) => node.kind === "section" && ["version", "since"].includes(String(node.attributes?.role)),
  );
  const main = meta.length
    ? { ...docs.documentation, content: content.filter((node) => !meta.includes(node)), markdown: "" }
    : docs.documentation;
  return (
    <article>
      <div className="declaration-heading">
        <h2>
          <Identifier text={symbol.kind === "implementation" ? implementationTitle(symbol) : symbol.name} />
          {callable && (
            <span className="call-suffix" aria-hidden="true">
              ()
            </span>
          )}
        </h2>

        {meta.length > 0 && (
          <div className="source-meta">
            {meta.map((node, i) => (
              <div key={i}>
                <Tag aria-hidden="true" />
                {node.attributes?.role === "version" ? "Version" : "Since"}{" "}
                <DocumentContent content={node.children} hrefFor={hrefFor} className="source-note" />
              </div>
            ))}
          </div>
        )}
      </div>
      <Documentation documentation={main} hrefFor={hrefFor} />
      <TypeViews
        key={symbol.id}
        href={
          view.meta.language === "typescript" &&
          [
            "type-alias",
            "interface",
            "function",
            "method",
            "property",
            "variable",
            "index-signature",
            "call-signature",
          ].includes(symbol.kind)
            ? (hrefFor({ target: symbol.id }) ?? "")
            : ""
        }
        text={signature.text}
        source={
          symbol.source && (
            <span className="source-file">
              {symbol.source.file}
              {symbol.source.start && ":" + symbol.source.start[0]}
            </span>
          )
        }
        tools={
          <>
            {variants.length > 1 && (
              <nav aria-label="Overloads" className="variants">
                <span>Overload</span>
                <div>
                  {variants.map((item) => (
                    <DocsLink
                      key={item.symbol?.id}
                      aria-current={item.symbol?.id === symbol.id ? "page" : undefined}
                      href={href(item)}
                    >
                      {item.symbol?.overload}
                      <PendingSelection />
                    </DocsLink>
                  ))}
                </div>
              </nav>
            )}
          </>
        }
      >
        <Suspense fallback={<SignatureSkeleton showToolbar={false} />}>
          <CodeBlock
            signature
            text={signature.text}
            expression={declaration}
            hrefFor={hrefFor}
            language={view.meta.language}
          />
        </Suspense>
      </TypeViews>
      <SignatureTables signature={signature} docs={docs} view={view} hrefFor={hrefFor} />
      <TypeAncestry symbol={symbol} view={view} hrefFor={hrefFor} />
      {view.meta.language === "rust" && <RustParameters {...{ symbol, docs, view, hrefFor }} />}
      <EventsTable events={symbol.events} view={view} hrefFor={hrefFor} />
      <InheritedTable members={symbol.inherited_members} view={view} hrefFor={hrefFor} />
      <DocumentContent content={docs.details} hrefFor={hrefFor} className="prose doc-details" />
    </article>
  );
}
