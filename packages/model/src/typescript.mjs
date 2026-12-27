// Display-only transformations of linked declarations. The compiler parses
// syntax, but never loads modules, checks arbitrary programs, or runs input.
const bytes = new TextEncoder();
const length = (text) => bytes.encode(text).length;
const raw = (text) => ({ text, references: [] });
const original = (s) => ({ text: s.signature.text, references: s.signature.excerpt_references ?? [] });

function slice(expr, start, end) {
  const offset = length(expr.text.slice(0, start));
  const text = expr.text.slice(start, end);
  const limit = offset + length(text);
  const references = [];
  for (const link of expr.references ?? []) {
    if (link.span && link.span[0] >= offset && link.span[1] <= limit)
      references.push({ ...link, span: link.span.map((n) => n - offset) });
  }
  return { text, references };
}

function join(parts, separator = "") {
  const result = raw("");
  let offset = 0;
  for (const [index, part] of parts.entries()) {
    if (index) {
      result.text += separator;
      offset += length(separator);
    }
    const text = typeof part === "string" ? part : part.text;
    for (const link of part.references ?? []) {
      if (link.span) result.references.push({ ...link, span: link.span.map((n) => offset + n) });
    }
    offset += length(text);
    if (offset > 24000 || result.references.length > 2000) throw limit;
    result.text += text;
  }
  return result;
}

const limit = Symbol("display limit");
const utilities = new Set(["Record", "Partial", "Required", "Readonly", "Pick", "Omit"]);
const memberKinds = new Set([
  "method",
  "property",
  "call-signature",
  "index-signature",
  "constructor",
  "getter",
  "setter",
]);

function objectType(members) {
  if (!members.length) return raw("{}");
  const body = join(members, "; ");
  if (!body.text.includes("\n") && body.text.length < 68) return join(["{ ", body, " }"]);
  return join(["{\n  ", join(members, ";\n  "), ";\n}"]);
}

// resolve() is supplied by the host. It can read a single declaration, follow
// a pinned dependency, or serve symbols directly from a linked in-memory model.
export async function typescriptSignature(ts, symbol, mode, resolve, members, maxDepth = 6) {
  if (mode !== "expand" && mode !== "simplify") throw new TypeError("Unknown TypeScript view");
  if (!Number.isInteger(maxDepth) || maxDepth < 1 || maxDepth > 6) throw new RangeError("Invalid type depth");
  let more = false;
  const finish = (value) => ({ ...value, canExpand: more && maxDepth < 6 });
  let budget = 1100;
  const parse = (source) =>
    ts.createSourceFile("view.d.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  function parseType(expr) {
    const prefix = "type T = ";
    const file = parse(prefix + expr.text);
    if (file.parseDiagnostics.length || file.statements.length !== 1) return;
    const node = file.statements[0].type;
    const part = (n) => slice(expr, n.getStart(file) - prefix.length, n.end - prefix.length);
    return { node, part };
  }

  function utility(name, args) {
    if (!args[0]) return;
    const first = parseType(args[0]);
    if (!first) return;
    const { node, part } = first;
    if (name === "Record" && args[1]) {
      if (/^(string|number|symbol)$/.test(args[0].text))
        return join(["{ [key: ", args[0], "]: ", args[1], " }"]);
      const keys = ts.isUnionTypeNode(node) ? node.types : [node];
      if (
        keys.length <= 32 &&
        keys.every(
          (k) => ts.isLiteralTypeNode(k) && (ts.isStringLiteral(k.literal) || ts.isNumericLiteral(k.literal)),
        )
      )
        return objectType(keys.map((k) => join([part(k), ": ", args[1]])));
      return;
    }
    if (!ts.isTypeLiteralNode(node) || node.members.length > 48) return;
    const selected = new Set();
    if (name === "Pick" || name === "Omit") {
      const keys = args[1] && parseType(args[1])?.node;
      if (!keys) return;
      for (const k of ts.isUnionTypeNode(keys) ? keys.types : [keys]) {
        if (!ts.isLiteralTypeNode(k) || !ts.isStringLiteral(k.literal)) return;
        selected.add(k.literal.text);
      }
    }
    const result = [];
    for (const field of node.members) {
      if (!ts.isPropertySignature(field) || !field.name || !field.type || field.name.text === undefined)
        return;
      if (name === "Pick" && !selected.has(field.name.text)) continue;
      if (name === "Omit" && selected.has(field.name.text)) continue;
      const readonly =
        name === "Readonly" || field.modifiers?.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword);
      const optional = name === "Partial" || (name !== "Required" && field.questionToken);
      result.push(
        join([readonly ? "readonly " : "", part(field.name), optional ? "?: " : ": ", part(field.type)]),
      );
    }
    if (name === "Pick" && result.length !== selected.size) return;
    return objectType(result);
  }

  // Keep the original declaration around the changed type nodes, including
  // overload spelling, parameter patterns, modifiers, and whitespace.
  async function declaration(owner, env, seen) {
    const expr = original(owner);
    if (expr.text.length > 16000) throw limit;
    const member = memberKinds.has(owner.kind);
    const prefix = member ? "interface View { " : "";
    const file = parse(prefix + expr.text + (member ? "\n}" : ""));
    const root = file.statements[0];
    const item = member
      ? root?.members?.[0]
      : root && ts.isVariableStatement(root)
        ? root.declarationList.declarations[0]
        : root;
    if (!item || file.parseDiagnostics.length) return expr;
    const nodes = [...(item.parameters ?? []).map((p) => p.type), item.type].filter(Boolean);
    const output = [];
    let cursor = 0;
    for (const node of nodes) {
      const start = node.getStart(file) - prefix.length,
        end = node.end - prefix.length;
      output.push(slice(expr, cursor, start), await type(slice(expr, start, end), owner, env, seen, false));
      cursor = end;
    }
    return join([...output, slice(expr, cursor, expr.text.length)]);
  }

  async function shape(owner, env, seen, filter) {
    const children = await members(owner);
    if (!children?.length || children.length > 48) return;
    const fields = [];
    for (const child of children) {
      if (filter && !filter.has(child.name)) continue;
      const value = await declaration(child, env, seen);
      fields.push(slice(value, 0, value.text.replace(/[;,]\s*$/, "").length));
    }
    if (!fields.length) return;
    const own = objectType(fields);
    if (!owner.signature.heritage?.length) return own;
    const bases = [];
    for (const base of owner.signature.heritage) bases.push(await type(base.type, owner, env, seen, false));
    return join([...bases, own], " & ");
  }

  async function type(expr, owner, env, seen, force, filter) {
    if (expr.text.length > 8192) return expr;
    const parsed = parseType(expr);
    if (!parsed?.node) return expr;
    const { node, part } = parsed;
    async function visit(n, depth = 0) {
      if (--budget < 0 || depth > 40) throw limit;
      const current = part(n);
      if (ts.isTypeReferenceNode(n)) {
        const name = part(n.typeName);
        const refs = name.references.filter((r) => r.spelling === name.text);
        const ref = refs[0]?.reference;
        const binding = env.get(ref?.target);
        if (binding) return binding;
        const builtin = utilities.has(name.text) && (!ref || ref.package?.name === "typescript");
        // A wrapper such as Promise does not consume a level. When unfolding
        // a generic alias, substitute its arguments even at the depth limit.
        const allowed = seen.size <= maxDepth;
        const candidate =
          ref && ref.package?.name !== "typescript" && ref.kind !== "type-parameter" && !seen.has(ref.target);
        if (!allowed && (builtin || candidate)) more = true;
        const referenced = allowed && candidate && !builtin ? await resolve(ref, owner) : undefined;
        const opensAlias = referenced?.kind === "type-alias" || referenced?.kind === "interface";
        const args = [];
        for (const arg of n.typeArguments ?? []) {
          if (allowed && builtin && !args.length) {
            const key = n.typeArguments[1];
            const only =
              name.text === "Pick" && key && ts.isLiteralTypeNode(key) && ts.isStringLiteral(key.literal)
                ? new Set([key.literal.text])
                : undefined;
            args.push(await type(part(arg), owner, env, seen, true, only));
          } else if (opensAlias && mode === "expand") {
            args.push(await type(part(arg), owner, env, new Set(seen).add(Symbol()), false));
          } else args.push(await visit(arg, depth + 1));
        }
        if (allowed && builtin && (mode === "expand" || name.text !== "Record")) {
          const result = utility(name.text, args);
          if (result) return result;
        }
        if (referenced && !seen.has(referenced.id)) {
          const next = new Set(seen).add(referenced.id);
          const bindings = new Map(env);
          const generics = referenced.signature.generics ?? [];
          for (const [i, g] of generics.entries()) {
            const value = args[i] ?? g.default;
            if (g.binding && value) bindings.set(g.binding, value);
          }
          if (referenced.kind === "type-alias" && referenced.signature.declared_type) {
            const expanded = await type(
              referenced.signature.declared_type,
              referenced,
              bindings,
              next,
              force,
              filter,
            );
            if (mode === "expand" || force || expanded.text.length <= current.text.length) return expanded;
          }
          if (referenced.kind === "interface" && (mode === "expand" || force)) {
            const expanded = await shape(referenced, bindings, next, filter);
            if (expanded) return expanded;
          }
        }
        return args.length ? join([name, "<", join(args, ", "), ">"]) : current;
      }
      if (ts.isUnionTypeNode(n) || ts.isIntersectionTypeNode(n)) {
        const union = ts.isUnionTypeNode(n);
        const parts = [];
        for (const item of n.types) {
          const value = await visit(item, depth + 1);
          const child = parseType(value)?.node;
          if (
            child &&
            (ts.isFunctionTypeNode(child) ||
              ts.isConditionalTypeNode(child) ||
              ts.isConstructorTypeNode(child) ||
              (!union && ts.isUnionTypeNode(child)))
          )
            parts.push(join(["(", value, ")"]));
          else parts.push(value);
        }
        if (mode === "simplify") {
          // Equal spellings can refer to different declarations in different packages.
          const unique = new Map(
            parts.map((p) => [JSON.stringify([p.text, p.references.map((r) => r.reference)]), p]),
          );
          let terms = [...unique.values()];
          const identity = union ? "never" : "unknown";
          if (terms.some((p) => p.text !== identity)) terms = terms.filter((p) => p.text !== identity);
          if (!union && terms.some((p) => p.text === "never")) return raw("never");
          if (!union && terms.length > 1) {
            // Merge only disjoint plain object fields. Preserve conflicting
            // properties, overloads and index signatures as intersections.
            const fields = new Map();
            for (const term of terms) {
              const parsed = parseType(term);
              if (!parsed || !ts.isTypeLiteralNode(parsed.node) || !parsed.node.members.length)
                return join(terms, " & ");
              for (const field of parsed.node.members) {
                if (
                  !ts.isPropertySignature(field) ||
                  field.name.text === undefined ||
                  fields.has(field.name.text)
                )
                  return join(terms, " & ");
                const value = parsed.part(field);
                fields.set(field.name.text, slice(value, 0, value.text.replace(/[;,]$/, "").length));
              }
            }
            return objectType([...fields.values()]);
          }
          return join(terms, union ? " | " : " & ");
        }
        return join(parts, union ? " | " : " & ");
      }
      const children = [];
      ts.forEachChild(n, (child) => {
        children.push(child);
      });
      if (!children.length) return current;
      let cursor = n.getStart();
      const parts = [];
      for (const child of children) {
        const start = child.getStart();
        if (start < cursor) continue;
        parts.push(slice(current, cursor - n.getStart(), start - n.getStart()));
        let value = await visit(child, depth + 1);
        if (
          ts.isTypeReferenceNode(child) &&
          (ts.isArrayTypeNode(n) || ts.isIndexedAccessTypeNode(n) || ts.isTypeOperatorNode(n))
        ) {
          const inner = parseType(value)?.node;
          if (
            inner &&
            (ts.isUnionTypeNode(inner) ||
              ts.isIntersectionTypeNode(inner) ||
              ts.isFunctionTypeNode(inner) ||
              ts.isConditionalTypeNode(inner))
          )
            value = join(["(", value, ")"]);
        }
        parts.push(value);
        cursor = child.end;
      }
      return join([...parts, slice(current, cursor - n.getStart(), current.text.length)]);
    }
    return visit(node);
  }
  try {
    const seen = new Set([symbol.id]);
    if (symbol.kind === "interface") {
      if (mode === "expand") seen.add(Symbol());
      const body = await shape(symbol, new Map(), seen);
      if (body)
        return finish(
          join([
            "type ",
            symbol.name,
            symbol.signature.generics?.length
              ? "<" + symbol.signature.generics.map((g) => g.declaration).join(", ") + ">"
              : "",
            " = ",
            body,
            ";",
          ]),
        );
    }
    return finish(await declaration(symbol, new Map(), seen));
  } catch (err) {
    if (err === limit || err instanceof RangeError)
      return { ...original(symbol), canExpand: false, limited: true };
    throw err;
  }
}
