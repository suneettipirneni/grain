import { docContext, excerpts, safeUrl, signatureLinks } from "./content.mjs";
import { siteKind } from "./routes.mjs";

export function visible(symbol) {
  return symbol && !symbol.hidden && symbol.visibility !== "private" && symbol.release !== "internal";
}

export function byKind(items, kindOf) {
  const result = new Map();
  for (const item of items) {
    const key = kindOf(item);
    if (!result.has(key)) result.set(key, []);
    result.get(key).push(item);
  }
  return result;
}

export function overloads(nodes) {
  if (nodes.length === 1) return nodes[0];
  const variants = nodes.map((node, index) => ({ ...node, overloadIndex: index + 1 }));
  return { ...variants[0], overloads: variants };
}

export function createPageProjector({ ownerOf, symbolOf, childrenOf, resolve, resolveType, resolveSignature, sourceBase }) {
  const expression = (type, text) => excerpts(type && resolveType(type), resolve, text);
  function sourceLocation(symbol) {
    const authored = safeUrl(symbol.source?.url);
    if (authored) return { sourceURL: authored, sourceLine: symbol.source.start[0] };
    const owner = ownerOf(symbol.id);
    const comment = symbol.extensions?.jsdoc?.source;
    const file = comment ? `src/${comment.file}` : symbol.source?.file;
    const segments = file?.split("/");
    if (!segments) return undefined;
    if (segments.some(segment => !segment || segment === "." || segment === "..")) return undefined;
    const published = owner?.pkg.extensions?.registry && owner.version === owner.pkg.id.version;
    const base = published
      ? `https://cdn.jsdelivr.net/npm/${owner.pkg.id.name}@${encodeURIComponent(owner.pkg.id.version)}/`
      : typeof sourceBase === "function" ? sourceBase(symbol.id) : sourceBase;
    if (!base || segments[0] === "dependencies") return undefined;
    return {
      sourceURL: new URL(segments.map(encodeURIComponent).join("/"), base).href,
      sourceLine: comment?.line ?? symbol.source?.start[0],
    };
  }
  function node(symbol, signature = symbol.signature) {
    const docs = docContext(symbol.documentation, resolve);
    const links = signature.excerpt_references?.length && signatureLinks(resolveSignature(signature), resolve);
    const heritage = kind => {
      const types = (signature.heritage ?? []).filter(item => item.kind === kind);
      if (!types.length) return undefined;
      return types.flatMap(item => expression(item.type).map(excerpts => ({
        type: kind === "extends" ? "Extends" : "Implements",
        excerpts,
      })));
    };
    return {
      kind: siteKind(symbol.kind) ?? symbol.kind,
      displayName: symbol.name,
      sourceExcerpt: signature.text,
      ...(links?.length ? { sourceExcerptLinks: links } : {}),
      ...sourceLocation(symbol),
      isStatic: /^(?:(?:public|protected|declare|export|abstract|readonly)\s+)*static\s/.test(signature.text),
      isProtected: symbol.visibility === "protected",
      isOptional: ["property", "method"].includes(symbol.kind) && /^[^(:\n]*\?\s*[:(]/.test(signature.text),
      summary: docs.summary,
      returnTypeExcerpt: expression(signature.result_type, signature.result),
      typeExcerpt: expression(signature.declared_type, signature.result),
      parameters: (signature.parameters ?? []).map(parameter => ({
        name: parameter.name,
        typeExcerpt: expression(parameter.type, parameter.type_text),
        isOptional: parameter.optional,
        defaultValue: parameter.default?.text,
        description: docs.parameter(parameter.name),
      })),
      typeParameters: (signature.generics ?? []).map(parameter => ({
        name: parameter.name,
        constraintsExcerpt: expression(parameter.bounds?.[0]) ?? [],
        defaultExcerpt: expression(parameter.default) ?? [],
        description: docs.generic(parameter.name),
      })),
      extends: heritage("extends"),
      implements: heritage("implements"),
    };
  }

  function page(symbol, title) {
    const view = { ...node(symbol), displayName: title };
    const own = childrenOf(symbol.id) ?? [];
    const members = new Map(own.map(item => [item.id, { symbol: item }]));
    for (const item of symbol.inherited_members ?? []) {
      const inherited = symbolOf(item.target.target);
      if (!visible(inherited) || members.has(inherited.id)) continue;
      members.set(inherited.id, { symbol: inherited, signature: item.signature, inheritedFrom: resolve(item.target)?.uri });
    }
    const kinds = byKind(members.values(), entry => entry.symbol.kind);
    const memberNode = entry => ({ ...node(entry.symbol, entry.signature), inheritedFrom: entry.inheritedFrom });
    if (kinds.has("constructor")) view.construct = memberNode(kinds.get("constructor")[0]);
    if (symbol.kind === "enum") {
      view.members = (kinds.get("enum-member") ?? []).map(entry => ({
        ...memberNode(entry), initializerExcerpt: expression(entry.symbol.signature.declared_type, entry.symbol.signature.result),
      }));
    } else {
      const methods = byKind(kinds.get("method") ?? [], entry => entry.symbol.name);
      const properties = [
        ...(kinds.get("property") ?? []), ...(kinds.get("getter") ?? []),
        ...(kinds.get("setter") ?? []).filter(entry => !kinds.get("getter")?.some(getter => getter.symbol.name === entry.symbol.name)),
      ];
      const events = (symbol.events ?? []).map(event => node({
        ...symbolOf(event.target?.target), name: event.name, kind: "event",
        signature: { text: event.name, parameters: event.parameters },
      }));
      view.members = {
        properties: properties.map(memberNode),
        methods: [...methods.values()].map(items => overloads(items.map(memberNode))),
        events,
      };
    }
    return view;
  }

  return page;
}
