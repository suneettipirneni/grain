import { resolveExcerptReferences } from "@graindocs/model";

export function excerptMethods(lookup, resolve, language) {
  function resolveExcerpt(excerpt, options = {}) {
    const syntax = options.language ?? language;
    return resolve(
      resolveExcerptReferences(
        excerpt,
        (token) => {
          const refs = new Map();
          const path =
            /^(rust|rs)$/i.test(syntax) && token.spelling.startsWith("crate::")
              ? token.path.slice(1)
              : token.path;
          for (const entry of lookup(path, options)) {
            const ref = entry.export.target;
            if (ref.target || ref.link_url || ref.url)
              refs.set(ref.target ?? ref.link_url ?? ref.url, ref);
          }
          return refs.values();
        },
        { language: syntax },
      ),
    );
  }
  function symbolsInExcerpt(excerpt, options) {
    const { parts, unpositioned } = resolveExcerpt(excerpt, options);
    const symbols = new Map();
    for (const group of [...parts.map((part) => part.targets), unpositioned]) {
      for (const { symbol } of group)
        if (symbol) symbols.set(symbol.id, symbol);
    }
    return [...symbols.values()];
  }
  return { resolveExcerpt, symbolsInExcerpt };
}
