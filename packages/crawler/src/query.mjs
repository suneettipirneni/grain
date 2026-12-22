export { connect } from "./connection.mjs";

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
export const membersOf = (path, options) => ({ path, options });
function predicate(column, value, negate) {
  if (!column?.indexed || column === symbols.path) throw new TypeError("Expected a scalar index column");
  return { column, value, negate };
}
export const eq = (column, value) => predicate(column, value, false);
export const ne = (column, value) => predicate(column, value, true);
export const asc = (column) => ({ column, direction: 1 });
export const desc = (column) => ({ column, direction: -1 });

const packageColumns = Object.fromEntries(
  ["alias", "ecosystem", "name", "version", "language"].map((key) => [
    key,
    Object.freeze({ key, indexed: true, package: true }),
  ]),
);

// A descriptor exposes the existing column objects. Its private tag is only
// used to add the kind predicate when selecting the entire declaration.
const entityKind = Symbol("AQL declaration kind");
function entity(kind) {
  return Object.freeze(Object.defineProperty({ ...symbols }, entityKind, { value: kind }));
}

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

export function select(fields) {
  if (fields === Package) return packages;
  const kind = fields?.[entityKind];
  if (kind) {
    return query({
      entity: true,
      scope: packages.plan,
      filters: [eq(symbols.kind, kind)],
    });
  }
  const projection = Object.entries(fields);
  if (
    !projection.length ||
    projection.some(([, col]) => !col || (symbols[col.key] !== col && packageColumns[col.key] !== col))
  )
    throw new TypeError("Select one or more AQL columns");
  return {
    from(source) {
      if (source.plan?.packages) {
        if (projection.some(([, col]) => !col.package)) throw new TypeError("Expected package columns");
        return query({ ...source.plan, projection });
      }
      const scope = source.scope;
      const owner = scope ? source.owner : source === symbols ? undefined : source;
      return query({ projection, owner, scope, filters: [] });
    },
  };
}

function query(plan) {
  function check(column) {
    if (!column?.indexed || column === symbols.path || Boolean(column.package) !== Boolean(plan.packages))
      throw new TypeError(plan.packages ? "Expected a package column" : "Expected a scalar symbol column");
  }
  const builder = {
    plan,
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
      if (source?.plan?.packages) return query({ ...plan, scope: source.plan, owner: undefined });
      if (source?.scope) return query({ ...plan, scope: source.scope, owner: source.owner });
      if (source === symbols) return query({ ...plan, scope: undefined, owner: undefined });
      if ((typeof source?.path === "string" || Array.isArray(source?.path)) && !source.plan)
        return query({ ...plan, scope: undefined, owner: source });
      throw new TypeError("Expected a package or symbol collection");
    };
  }
  if (plan.packages) {
    Object.assign(builder, packageColumns);
    builder.symbols = { scope: plan };
    builder.membersOf = (path, options) => ({ scope: plan, owner: membersOf(path, options) });
  }
  return builder;
}

export const packages = Object.freeze(
  query({ packages: true, projection: Object.entries(packageColumns), filters: [] }),
);
