import { safeSymbolLink } from "@graindocs/model";

export function linkTo(reference, symbol, hrefFor) {
  const href = safeHref(hrefFor?.(reference, symbol)) ?? safeSymbolLink(reference.link_url) ?? safeHref(reference.url);
  return { reference, symbol, href };
}

function safeHref(value) {
  if (typeof value !== "string") return undefined;
  const url = value.trim();
  if (!url || /[\\\u0000-\u001f\u007f]/u.test(url) || url.startsWith("//")) return undefined;
  const scheme = url.match(/^([a-z][a-z\d+.-]*):/i);
  return !scheme || /^(https?|mailto)$/i.test(scheme[1]) ? url : undefined;
}

export function withLinks(resolved, hrefFor) {
  const target = link => ({ ...link, ...linkTo(link.reference, link.symbol, hrefFor) });
  return {
    parts: resolved.parts.map(part => ({
      ...part, targets: part.targets.map(target),
    })),
    unpositioned: resolved.unpositioned.map(target),
  };
}
