export function safeSymbolLink(value) {
  if (typeof value !== "string" || /[\\\p{White_Space}\p{Cc}]/u.test(value)) return undefined;
  if (/^https?:\/\/[^/?#]/i.test(value)) return value;
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  if (value.startsWith("#") && value.length > 1) return value;
  return undefined;
}

export function createSymbolLinkResolver(rules = [], context = {}) {
  for (const rule of rules) {
    if (!rule.target && !rule.path?.length) throw new TypeError("A symbol link needs a target ID or nonempty path");
    if (!safeSymbolLink(rule.url)) throw new TypeError("A symbol link URL must be HTTP(S), a site-relative path, or an anchor");
  }
  return (reference, symbol) => {
    const target = symbol?.id ?? reference.target;
    const path = reference.path ?? [];
    const kind = symbol?.kind ?? reference.kind;
    const { package: origin, language } = context;
    const pkg = packageOf(target) ?? reference.package ?? origin;
    return rules.find(rule => (rule.target === undefined || rule.target === target)
      && (rule.path === undefined || rule.path.length === path.length && rule.path.every((segment, index) => segment === path[index]))
      && (rule.kind === undefined || rule.kind === kind)
      && (rule.language === undefined || rule.language === language)
      && (rule.package === undefined || pkg && rule.package.name === pkg.name
        && (rule.package.version === undefined || rule.package.version === pkg.version)
        && (rule.package.ecosystem === undefined || rule.package.ecosystem === (pkg.ecosystem ?? origin?.ecosystem))))?.url;
  };
}

function packageOf(target) {
  // Grain-generated IDs carry a coordinate. Extension-defined IDs can be opaque.
  const match = /^([a-z][a-z0-9-]*):([^#]+)@([^@#]+)#/.exec(target ?? "");
  if (match) return { ecosystem: match[1], name: match[2], version: match[3] };
  return undefined;
}
