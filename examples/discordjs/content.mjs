export function safeUrl(value) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

const plain = text => ({ kind: "PlainText", text });

export function docContext(documentation, link) {
  const tree = documentation?.content ?? [];
  const section = (role, name) => tree.filter(node => node.kind === "section"
    && node.attributes?.role === role && (name === undefined || node.attributes?.name === name));
  function convert(nodes) {
    return nodes.flatMap(node => {
      switch (node.kind) {
        case "link": {
          const label = node.children?.map(child => child.text ?? "").join("") || node.text;
          const target = link(node.reference);
          if (!label) return [];
          return [{
            kind: "LinkTag", text: label, uri: target?.uri ?? target?.href ?? safeUrl(node.attributes?.url),
            resolvedPackage: target?.uri ? { packageName: target.packageName, version: target.version } : undefined,
          }];
        }
        case "code-span":
        case "inline-code": return [{ kind: "CodeSpan", text: node.text ?? node.children?.map(child => child.text ?? "").join("") ?? "" }];
        case "code-block": return [{
          kind: "FencedCode", language: node.attributes?.language ?? "text",
          text: node.text ?? node.children?.map(child => child.text ?? "").join("") ?? "",
        }];
        case "soft-break": return [plain(" ")];
        default: {
          if (node.children?.length) {
            const children = convert(node.children);
            if (node.kind === "paragraph") children.push(plain("\n\n"));
            return children;
          }
          return node.text ? [plain(node.text)] : [];
        }
      }
    });
  }
  const blocks = (role, name) => section(role, name).map(node => convert(node.children ?? []));
  return {
    parameter: name => blocks("param", name).flat(),
    generic: name => blocks("typeParam", name).flat(),
    summary: {
      summarySection: [
        ...((tree.some(node => node.kind !== "section") ? convert(tree.filter(node => node.kind !== "section"))
          : documentation?.summary ? [plain(documentation.summary)] : [])),
        ...blocks("remarks").flat(),
      ],
      deprecatedBlock: blocks("deprecated").flat(),
      unstableBlock: blocks("experimental").flat(),
      returnsBlock: [...blocks("returns").flat(), ...blocks("return").flat()],
      exampleBlocks: blocks("example"),
      seeBlocks: blocks("see"),
      defaultValueBlock: blocks("defaultValue").flat(),
    },
  };
}

export function excerpts(view, link, fallback) {
  if (!view) return fallback ? [[{ text: fallback }]] : undefined;
  return [view.parts.map(part => {
    const [reference] = part.targets;
    const target = part.targets.length === 1 ? link(reference.reference) : undefined;
    return { text: part.text, href: target?.href, resolvedItem: target?.uri ? target : undefined };
  })];
}

export function signatureLinks(view, resolve) {
  let end = 0;
  return view.parts.flatMap(part => {
    const start = end;
    end += part.text.length;
    const destinations = new Set();
    for (const { reference } of part.targets) {
      const target = resolve(reference);
      if (target?.uri) {
        destinations.add(`/docs/packages/${encodeURIComponent(target.packageName)}/${encodeURIComponent(target.version)}/${target.uri}`);
      } else if (target?.href) destinations.add(target.href);
      else return [];
    }
    return destinations.size === 1 ? [{ start, end, href: destinations.values().next().value }] : [];
  });
}
