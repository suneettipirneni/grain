import { Fragment, type ComponentType, type ReactNode } from "react";
import Markdown, { defaultUrlTransform } from "react-markdown";
import type { DocNode, Documentation, Reference } from "@graindocs/model";

export type LinkComponent = ComponentType<{
  href: string;
  children: ReactNode;
}>;
export type HrefFor = (reference: Reference) => string | undefined;

export function Anchor({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return <a href={href}>{children}</a>;
}

export function nodeText(node: DocNode): string {
  return (node.text ?? "") + (node.children?.map(nodeText).join("") ?? "");
}

const tags = {
  paragraph: "p",
  emphasis: "em",
  strong: "strong",
  code: "code",
  strikethrough: "del",
  list: "ul",
  "list-item": "li",
  blockquote: "blockquote",
  "definition-list": "dl",
  "definition-term": "dt",
  definition: "dd",
  "table-cell": "td",
} as const;

type RenderCode = (text: string, language?: string) => ReactNode;

function renderNodes(
  nodes: DocNode[],
  hrefFor: HrefFor,
  Link: LinkComponent,
  code?: RenderCode,
): ReactNode {
  function render(node: DocNode): ReactNode {
    const children = node.children ?? [];
    const body = (
      <>
        {node.text}
        {renderNodes(children, hrefFor, Link, code)}
      </>
    );
    if (Object.hasOwn(tags, node.kind)) {
      const Tag = tags[node.kind as keyof typeof tags];
      return <Tag>{body}</Tag>;
    }
    const attrs = node.attributes ?? {};
    switch (node.kind) {
      case "link": {
        const href = node.reference && hrefFor(node.reference);
        return href ? <Link href={href}>{body}</Link> : body;
      }
      case "heading":
        return <h3>{body}</h3>;
      case "ordered-list":
        return (
          <ol start={typeof attrs.start === "number" ? attrs.start : undefined}>
            {body}
          </ol>
        );
      case "code-block":
        return (
          <pre>
            <code>
              {code
                ? code(
                    nodeText(node),
                    typeof attrs.language === "string"
                      ? attrs.language
                      : undefined,
                  )
                : nodeText(node)}
            </code>
          </pre>
        );
      case "section":
      case "admonition": {
        const title = [attrs.role, attrs.name]
          .filter((value) => typeof value === "string")
          .join(" ");
        return (
          <section>
            {title && <h3>{title}</h3>}
            {body}
          </section>
        );
      }
      case "table":
        return (
          <table>
            {renderNodes(
              children.filter((child) => child.kind === "table-head"),
              hrefFor,
              Link,
              code,
            )}
            <tbody>
              {renderNodes(
                children.filter((child) => child.kind !== "table-head"),
                hrefFor,
                Link,
                code,
              )}
            </tbody>
          </table>
        );
      case "table-head": {
        const cells =
          children[0]?.kind === "table-row"
            ? (children[0].children ?? [])
            : children;
        return (
          <thead>
            <tr>
              {cells.map((cell, i) => (
                <th key={i}>
                  {cell.text}
                  {renderNodes(cell.children ?? [], hrefFor, Link, code)}
                </th>
              ))}
            </tr>
          </thead>
        );
      }
      case "table-row":
        return <tr>{body}</tr>;
      case "hard-break":
        return <br />;
      case "soft-break":
        return "\n";
      case "rule":
        return <hr />;
      case "image": {
        const src =
          typeof attrs.url === "string" && hrefFor({ url: attrs.url });
        return src ? <img src={src} alt={nodeText(node)} /> : body;
      }
      default:
        return body;
    }
  }
  return nodes.map((node, i) => <Fragment key={i}>{render(node)}</Fragment>);
}

export function safeDestination(value: string | undefined) {
  value = value?.trim();
  if (
    !value ||
    value.startsWith("//") ||
    /[\\\u0000-\u001f\u007f]/u.test(value)
  )
    return undefined;
  return defaultUrlTransform(value) || undefined;
}

export function Prose({
  docs,
  code,
  hrefFor,
  Link,
}: {
  docs: Documentation;
  code?: RenderCode;
  hrefFor: HrefFor;
  Link: LinkComponent;
}) {
  if (docs.content?.length)
    return renderNodes(docs.content, hrefFor, Link, code);
  return (
    <Markdown
      skipHtml
      urlTransform={(value) => hrefFor({ url: value }) ?? ""}
      components={{
        code: ({ className, children }) => (
          <code className={className}>
            {code && typeof children === "string"
              ? code(children, className?.replace(/^language-/, ""))
              : children}
          </code>
        ),
        a: ({ href, children }) =>
          href ? <Link href={href}>{children}</Link> : <>{children}</>,
      }}
    >
      {docs.markdown || docs.summary}
    </Markdown>
  );
}
