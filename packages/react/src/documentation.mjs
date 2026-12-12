import { linkTo } from "./references.mjs";

export function resolveDocumentation(crawler, documentation, hrefFor) {
  const resolve = reference => linkTo(reference, crawler.resolve(reference), hrefFor);
  function visit({ children, ...node }) {
    return {
      ...node,
      children: children?.map(visit),
      link: node.reference && resolve(node.reference),
    };
  }
  return {
    documentation,
    content: documentation.content?.map(visit) ?? [],
    links: (documentation.links ?? []).filter(link => !link.private)
      .map(link => ({ ...link, ...resolve(link.reference) })),
    inherit: documentation.inherit && resolve(documentation.inherit),
  };
}
