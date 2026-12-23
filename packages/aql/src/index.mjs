export const Kind = Object.freeze({
  Namespace: "namespace",
  TypeParameter: "type-parameter",
  Class: "class",
  Interface: "interface",
  Enum: "enum",
  EnumMember: "enum-member",
  Function: "function",
  Method: "method",
  Constructor: "constructor",
  CallSignature: "call-signature",
  IndexSignature: "index-signature",
  Getter: "getter",
  Setter: "setter",
  Variable: "variable",
  TypeAlias: "type-alias",
  Property: "property",
  AssociatedConstant: "associated-constant",
  AssociatedType: "associated-type",
  Constant: "constant",
  Field: "field",
  Impl: "impl",
  Macro: "macro",
  Module: "module",
  Parameter: "parameter",
  Static: "static",
  Struct: "struct",
  Trait: "trait",
  Union: "union",
  Variant: "variant",
});

export const Visibility = Object.freeze({
  Private: "private",
  Package: "package",
  Protected: "protected",
  Public: "public",
});

export const Release = Object.freeze({
  Internal: "internal",
  Alpha: "alpha",
  Beta: "beta",
  Public: "public",
});

const indexed = ["id", "name", "kind", "path", "parent", "visibility", "release", "hidden", "overload"];
const details = [
  "signature",
  "documentation",
  "deprecation",
  "source",
  "relations",
  "inherited_members",
  "events",
  "extensions",
];
export const symbols = Object.freeze(
  Object.fromEntries(
    [...indexed, ...details].map((key) => [key, Object.freeze({ key, indexed: indexed.includes(key) })]),
  ),
);
// Tag collections so column aliases such as "plan" and "path" remain valid.
const collection = globalThis.Symbol("AQL collection");
function table(name, fields, body = []) {
  return Object.freeze(
    Object.fromEntries(
      [...fields, ...body].map((key) => [
        key,
        Object.freeze({ key, indexed: fields.includes(key), table: name }),
      ]),
    ),
  );
}
export const Symbol = table("bindings", ["id", "name", "path", "parentId"]);
export const Declaration = table("declarations", [...indexed, "symbolId"], details);
export const Export = table("exports", ["symbolId", "path", "entryPoint", "conditions", "release"]);
const tables = new Map([
  [Symbol, "bindings"],
  [Declaration, "declarations"],
  [Export, "exports"],
]);
const columns = new Set([Symbol, Declaration, Export].flatMap((descriptor) => Object.values(descriptor)));

function symbolSource(scope, owner) {
  return { [collection]: { scope, owner, filters: [] } };
}
export const membersOf = (path, options) => symbolSource(undefined, { path, options });
function predicate(column, value, negate) {
  if (!column?.indexed || column === symbols.path) throw new TypeError("Expected a scalar index column");
  if (column.table && (column.key === "path" || column.key === "conditions")) {
    if (!Array.isArray(value) || value.some((part) => typeof part !== "string"))
      throw new TypeError("Expected an array of strings");
    value = column.key === "conditions" ? [...new Set(value)].sort() : [...value];
  }
  return { column, value, negate };
}
export const eq = (column, value) => predicate(column, value, false);
export const ne = (column, value) => predicate(column, value, true);
export function inArray(column, values) {
  if (
    !column?.indexed ||
    ["path", "conditions", "hidden", "overload"].includes(column.key) ||
    !Array.isArray(values) ||
    values.some((value) => typeof value !== "string")
  )
    throw new TypeError("Expected an indexed text column and strings");
  return { column, value: [...values], negate: false, inArray: true };
}
export const asc = (column) => ({ column, direction: 1 });
export const desc = (column) => ({ column, direction: -1 });

const packageColumns = Object.fromEntries(
  ["alias", "ecosystem", "name", "version", "language"].map((key) => [
    key,
    Object.freeze({ key, indexed: true, package: true }),
  ]),
);

// Descriptors share the same columns and add a kind filter to the source.
const entityKind = globalThis.Symbol("AQL declaration kind");
function entity(kind) {
  return Object.freeze(Object.defineProperty({ ...symbols }, entityKind, { value: kind }));
}

// Navigation is an optional binary projection, never part of select(Package).
Object.defineProperty(packageColumns, "navigation", {
  value: Object.freeze({ key: "navigation", indexed: false, package: true }),
});
export const Package = Object.freeze(packageColumns);
export const Namespace = entity(Kind.Namespace);
export const TypeParameter = entity(Kind.TypeParameter);
export const Class = entity(Kind.Class);
export const Interface = entity(Kind.Interface);
export const Enum = entity(Kind.Enum);
export const EnumMember = entity(Kind.EnumMember);
export const Function = entity(Kind.Function);
export const Method = entity(Kind.Method);
export const Constructor = entity(Kind.Constructor);
export const CallSignature = entity(Kind.CallSignature);
export const IndexSignature = entity(Kind.IndexSignature);
export const Getter = entity(Kind.Getter);
export const Setter = entity(Kind.Setter);
export const Variable = entity(Kind.Variable);
export const TypeAlias = entity(Kind.TypeAlias);
export const Property = entity(Kind.Property);
export const AssociatedConstant = entity(Kind.AssociatedConstant);
export const AssociatedType = entity(Kind.AssociatedType);
export const Constant = entity(Kind.Constant);
export const Field = entity(Kind.Field);
export const Impl = entity(Kind.Impl);
export const Macro = entity(Kind.Macro);
export const Module = entity(Kind.Module);
export const Parameter = entity(Kind.Parameter);
export const Static = entity(Kind.Static);
export const Struct = entity(Kind.Struct);
export const Trait = entity(Kind.Trait);
export const Union = entity(Kind.Union);
export const Variant = entity(Kind.Variant);

function sourcePlan(source) {
  if (tables.has(source)) return { table: tables.get(source), scope: packages.plan, filters: [] };
  if (source === Package) return packages.plan;
  if (source === symbols) return { filters: [] };
  const kind = source?.[entityKind];
  if (kind) return { scope: packages.plan, filters: [eq(symbols.kind, kind)] };
  return source?.[collection];
}

function allRows(source, plan = sourcePlan(source)) {
  if (!plan) throw new TypeError("Expected an AQL collection");
  if (source === Package) return packages;
  if (source.plan === plan) return source;
  return query({ ...plan, entity: true });
}

export function select(fields) {
  if (!arguments.length) return { from: (source) => allRows(source) };
  const plan = sourcePlan(fields);
  if (plan) return allRows(fields, plan);
  const projection = Object.entries(fields);
  if (
    !projection.length ||
    projection.some(
      ([, col]) =>
        !col || (!columns.has(col) && symbols[col.key] !== col && packageColumns[col.key] !== col),
    )
  )
    throw new TypeError("Select one or more AQL columns");
  return {
    from(source) {
      const base = sourcePlan(source);
      if (!base) throw new TypeError("Expected an AQL collection");
      if (projection.some(([, col]) => !col.package && col.table !== base.table))
        throw new TypeError("Expected columns from the selected table");
      if (base.packages && projection.some(([, col]) => !col.package))
        throw new TypeError("Expected package columns");
      return query({ ...base, entity: false, projection });
    },
  };
}

function domain(column) {
  if (
    !column?.indexed ||
    (!columns.has(column) && (column.package ? packageColumns : symbols)[column.key] !== column)
  )
    throw new TypeError("Join keys must be indexed AQL columns");
  if (column.package) return "text";
  return ["path", "conditions", "hidden", "overload"].includes(column.key) ? column.key : "text";
}

export function on(left, right = left) {
  if (domain(left) !== domain(right)) throw new TypeError("Incompatible join columns");
  return Object.freeze({ left, right });
}

function join(left, right, keys, outer) {
  if (!right?.plan || right.plan.join || !keys.length)
    throw new TypeError("Expected a query and join keys");
  for (const key of keys) {
    if (!key?.right) throw new TypeError("Expected a join condition");
    on(key.left, key.right);
    if (
      (!key.left.package && key.left.table !== left.table) ||
      (!key.right.package && key.right.table !== right.plan.table)
    )
      throw new TypeError("Expected join keys from the selected tables");
    if ((left.packages && !key.left.package) || (right.plan.packages && !key.right.package))
      throw new TypeError("Expected a package join column");
  }
  const sides = {
    left: { ...left, joinKeys: keys.map((key) => key.left) },
    right: { ...right.plan, joinKeys: keys.map((key) => key.right) },
  };
  function build(count) {
    return {
      plan: { join: true, ...sides, outer, count },
      limit(n) {
        if (!Number.isSafeInteger(n) || n < 0) throw new RangeError("Invalid query limit");
        return build(n);
      },
    };
  }
  return build();
}

function query(plan) {
  function check(column) {
    if (column?.table !== plan.table) throw new TypeError("Expected columns from the selected table");
    if (!column?.indexed || column === symbols.path || Boolean(column.package) !== Boolean(plan.packages))
      throw new TypeError(plan.packages ? "Expected a package column" : "Expected a scalar symbol column");
  }
  const builder = {
    [collection]: plan,
    plan,
    innerJoin: (right, ...keys) => join(plan, right, keys, false),
    leftJoin: (right, ...keys) => join(plan, right, keys, true),
    where(...conditions) {
      for (const condition of conditions) check(condition.column);
      return query({ ...plan, filters: [...plan.filters, ...conditions] });
    },
    orderBy(order) {
      check(order.column);
      return query({ ...plan, order });
    },
    limit(count) {
      if (!Number.isSafeInteger(count) || count < 0) throw new RangeError("Invalid query limit");
      return query({ ...plan, count });
    },
  };
  if (plan.entity) {
    builder.from = (source) => {
      const base = sourcePlan(source);
      if (base?.packages) return query({ ...plan, scope: base, owner: undefined });
      if (plan.table) throw new TypeError("Expected a package selection");
      if (source === symbols || (source?.[collection] && !source.plan))
        return query({ ...plan, scope: base.scope, owner: base.owner });
      throw new TypeError("Expected a package or symbol collection");
    };
  }
  if (plan.packages) {
    Object.assign(builder, packageColumns);
    builder.symbols = symbolSource(plan);
    builder.membersOf = (path, options) => symbolSource(plan, { path, options });
  }
  return builder;
}

export const packages = Object.freeze(
  query({ packages: true, projection: Object.entries(packageColumns), filters: [] }),
);
