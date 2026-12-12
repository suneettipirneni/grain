function builtinTypeReferences(ts) {
  const names = ["any", "bigint", "boolean", "intrinsic", "never", "null", "number", "object", "string", "symbol", "undefined", "unknown", "void"];
  return new Map(names.flatMap(name => {
    const kind = ts.SyntaxKind[`${name[0].toUpperCase()}${name.slice(1)}Keyword`];
    return kind === undefined ? [] : [[kind, { kind: "builtin", path: [name], absolute: true }]];
  }));
}

function signatureTypes(ts, node, excerpt, referencesOf, indexOf, builtins) {
  function expression(type, text, prefix = 0) {
    if (!type) return undefined;
    const references = new Map();
    const file = type.getSourceFile();
    const start = type.getStart(file);
    const end = text === undefined ? type.end : start + text.length - prefix;
    function visit(child) {
      if (child.pos >= end) return;
      if (child.end <= end && child.parent?.name !== child) {
        const builtin = builtins.get(child.kind);
        const isName = ts.isIdentifier(child) || ts.isQualifiedName(child) || ts.isPropertyAccessExpression(child);
        const found = builtin && (child.kind !== ts.SyntaxKind.NullKeyword || child.parent?.kind === ts.SyntaxKind.LiteralType)
          ? [builtin] : isName ? referencesOf(child) : [];
        if (found.length) {
          for (const reference of found) {
            const link = { spelling: child.getText(file), span: [child.getStart(file), child.end], reference };
            references.set(JSON.stringify(link), link);
          }
          // A qualified name already names its leaf declaration.
          return;
        }
      }
      ts.forEachChild(child, visit);
    }
    visit(type);
    const links = [...references.values()];
    const positions = new Set(links.flatMap(link => link.span));
    const offsets = new Map();
    let previous = start;
    let bytes = text === undefined ? 0 : Buffer.byteLength(text.slice(0, prefix));
    for (const position of [...positions].sort((a, b) => a - b)) {
      bytes += Buffer.byteLength(file.text.slice(previous, position));
      offsets.set(position, bytes);
      previous = position;
    }
    for (const link of links) link.span = link.span.map(position => offsets.get(position));
    return { text: text ?? type.getText(file), references: links };
  }

  const type = expression(node.type ?? (ts.isTypeParameterDeclaration(node) ? node.constraint : undefined));
  const callable = ts.isFunctionLike(node) || ts.isIndexSignatureDeclaration(node);
  return {
    excerpt: expression(node, excerpt, ts.isVariableDeclaration(node) ? excerpt.indexOf(" ") + 1 : 0),
    parameters: node.parameters?.map(parameter => expression(parameter.type)) ?? [],
    result: callable ? type : undefined,
    declared: callable ? undefined : type,
    generics: node.typeParameters?.map(parameter => ({
      name: parameter.name.text,
      declaration: parameter.getText(),
      binding: indexOf(parameter),
      bounds: parameter.constraint ? [expression(parameter.constraint)] : [],
      default: expression(parameter.defaultType ?? parameter.default),
    })) ?? [],
    heritage: node.heritageClauses?.flatMap(clause => clause.types.map(type => ({
      kind: clause.token === ts.SyntaxKind.ImplementsKeyword ? "implements" : "extends",
      type: expression(type),
    }))) ?? [],
  };
}

function lexicalTypeParameter(ts, declarations, use) {
  if (declarations.length < 2 || !declarations.every(ts.isTypeParameterDeclaration)) return undefined;
  for (let scope = use.parent; scope; scope = scope.parent) {
    const local = declarations.find(declaration => declaration.parent === scope);
    if (local) return local;
  }
  return undefined;
}

module.exports = { builtinTypeReferences, signatureTypes, lexicalTypeParameter };
