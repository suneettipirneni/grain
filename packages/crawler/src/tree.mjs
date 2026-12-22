// Parent IDs model containment. Export aliases and extends edges are separate.
export function symbolTree(source) {
  const fragment = typeof source.summary === "function";
  const read = fragment ? source.declaration : id => source.symbol(id);
  const summaries = () => fragment ? source.meta.symbols : [...source.packages()].flatMap(pkg => pkg.symbols);
  let children;
  function members(id) {
    if (fragment) return source.membersOf(id);
    if (!children) {
      children = new Map();
      for (const item of summaries()) {
        if (!children.has(item.parent)) children.set(item.parent, []);
        children.get(item.parent).push(item);
      }
    }
    return children.get(id) ?? [];
  }

  function get(id) {
    if (id == null) return;
    const summary = fragment ? source.summary(id) : source.symbol(id);
    return summary && node(summary);
  }

  // Within a traversal, the same symbol always refers to the same node.
  const nodes = new Map();
  function node(summary) {
    if (nodes.has(summary.id)) return nodes.get(summary.id);
    const result = {
      id: summary.id,
      name: summary.name,
      kind: summary.kind,
      summary,
      get parent() { return get(summary.parent); },
      get children() { return members(summary.id).map(node); },
      *ancestors() {
        const seen = new Set([summary.id]);
        let parent = get(summary.parent);
        while (parent && !seen.has(parent.summary.id)) {
          seen.add(parent.summary.id);
          yield parent;
          parent = parent.parent;
        }
      },
      *walk() {
        const seen = new Set();
        const stack = [node(summary)];
        while (stack.length) {
          const current = stack.pop();
          if (seen.has(current.summary.id)) continue;
          seen.add(current.summary.id);
          yield current;
          for (const child of current.children.reverse()) stack.push(child);
        }
      },
      *bases(read) {
        const seen = new Set([summary.id]);
        let id = baseClass(read(node(summary)));
        while (id && !seen.has(id)) {
          seen.add(id);
          const parent = get(id);
          if (parent?.summary.kind !== "class") return;
          yield parent;
          id = baseClass(read(parent));
        }
      },
    };
    if (read) {
      Object.defineProperties(result, {
        declaration: { get: () => read(summary.id) },
        signature: { get: () => result.declaration.signature },
        documentation: { get: () => result.declaration.documentation },
      });
    }
    nodes.set(summary.id, result);
    return result;
  }

  return {
    get,
    get roots() { return summaries().filter(item => !item.parent).map(node); },
  };
}

// A type argument in Base<T> is not a base class.
export function baseClass(owner) {
  if (owner?.kind !== "class") return;
  return owner.signature.heritage?.find(edge => edge.kind === "extends")
    ?.type.references?.find(ref => ref.span?.[0] === 0)?.reference.target;
}

export function methodKey(method) {
  const modifiers = method.signature.text.trimStart()
    .match(/^(?:(?:public|protected|private|abstract|static|override|async|declare)\s+)*/)?.[0] ?? "";
  return (modifiers.includes("static") ? "static:" : "instance:") + method.name;
}

export function canOverride(member) {
  return member.kind === "method" && member.visibility !== "private" && !member.hidden;
}
