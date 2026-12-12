import {
  Children,
  cloneElement,
  Fragment,
  isValidElement,
  type ReactNode,
} from "react";
import type { ResolvedType } from "@graindocs/crawler";
import { type RenderContext, tokenLink } from "./render.js";

type WithChildren = { children?: ReactNode };
function codeText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(codeText).join("");
  return isValidElement<WithChildren>(node)
    ? codeText(node.props.children)
    : "";
}

/** Apply Grain spans to the original highlighted text nodes, preserving Fumadocs' markup. */
export function linkCode(
  children: ReactNode,
  resolve: (text: string) => ResolvedType,
  context: RenderContext,
) {
  const text = codeText(children);
  const links = [];
  let pos = 0;
  for (const part of resolve(text).parts) {
    const end = pos + part.text.length;
    if (part.targets.length === 1) {
      // A qualified name may span several highlighted tokens. Anchor its final identifier.
      const leaf = part.text.split(/::|\./).at(-1)!;
      links.push({ start: end - leaf.length, end, target: part.targets[0] });
    }
    pos = end;
  }
  if (!links.length) return children;
  const spans = links;
  let cursor = 0,
    next = 0;
  function visit(node: ReactNode): ReactNode {
    if (typeof node === "string" || typeof node === "number") {
      const value = String(node);
      const start = cursor;
      cursor += value.length;
      const runs: ReactNode[] = [];
      let local = 0;
      while (next < spans.length && spans[next].start < cursor) {
        const span = spans[next++];
        if (span.start < start || span.end > cursor) continue;
        const from = span.start - start,
          to = span.end - start;
        runs.push(
          value.slice(local, from),
          <Fragment key={from}>
            {tokenLink(value.slice(from, to), span.target, context)}
          </Fragment>,
        );
        local = to;
      }
      return runs.length ? [...runs, value.slice(local)] : node;
    }
    if (isValidElement<WithChildren>(node)) {
      if (node.type === "a" || typeof node.type !== "string") {
        cursor += codeText(node).length;
        return node;
      }
      return cloneElement(
        node,
        undefined,
        Children.map(node.props.children, visit),
      );
    }
    return node;
  }
  return Children.map(children, visit);
}
