// Fields describe data only. Application-specific layout, labels and URLs stay outside AQL.
const declaration = {
  id: true,
  name: true,
  kind: true,
  path: true,
  parent: true,
  visibility: true,
  release: true,
  overload: true,
  signature: {
    text: true,
    result: true,
    result_type: true,
    declared_type: true,
    heritage: true,
    generics: true,
    constraints: true,
    type_parameters: true,
    parameters: { name: true, type_text: true, optional: true, variadic: true },
    references: true,
    excerpt_references: true,
  },
  documentation: { summary: true, markdown: true, content: true },
  source: { file: true, start: true, end: true, url: true },
  deprecation: { note: true, since: true },
  relations: true,
  inherited_members: true,
  events: true,
};
declaration.children = declaration;
const packageFields = { id: true, language: true, entries: true, metadata: true };
const schema = { symbolId: true, entryPoint: true, conditions: true, path: true, declarations: declaration };

function validate(fields, shape, prefix = "", ancestors = new Set()) {
  if (!fields || typeof fields !== "object" || Array.isArray(fields) || !Object.keys(fields).length)
    throw TypeError("Select at least one field under " + (prefix || "exports"));
  if (ancestors.has(fields)) throw TypeError("Cyclic field selection");
  ancestors.add(fields);
  for (const [name, value] of Object.entries(fields)) {
    if (!Object.hasOwn(shape, name)) throw TypeError("Unknown field " + prefix + name);
    if (shape[name] === true) {
      if (value !== true) throw TypeError("Expected true for " + prefix + name);
    } else validate(value, shape[name], prefix + name + ".", ancestors);
  }
  ancestors.delete(fields);
}

export function project(value, fields) {
  if (value == null || fields === true) return value;
  if (Array.isArray(value)) return value.map((item) => project(item, fields));
  return Object.fromEntries(Object.entries(fields).map(([key, child]) => [key, project(value[key], child)]));
}

export function coordinate(spec) {
  if (typeof spec !== "string" || spec.lastIndexOf("@") < 1 || spec.endsWith("@"))
    throw TypeError("Specify a package and exact version.");
  return spec.includes(":") ? spec : "npm:" + spec;
}

export function packageQuery(spec, entry) {
  const point = typeof entry === "string" ? { path: entry } : (entry ?? { path: "." });
  if (
    entry === null ||
    !point.path ||
    typeof point.path !== "string" ||
    (point.conditions !== undefined && !strings(point.conditions))
  )
    throw TypeError("Invalid entry point");
  const target = { coordinate: coordinate(spec), entryPoint: point.path };
  if (point.conditions) target.conditions = [...new Set(point.conditions)].sort();
  function selection(filter) {
    return {
      select(fields) {
        validate(fields, schema);
        return structuredClone({ selection: true, ...target, ...filter, fields });
      },
    };
  }
  return {
    select(fields) {
      validate(fields, packageFields, "package.");
      return structuredClone({
        selection: true,
        ...target,
        allEntries: entry === undefined,
        fields: { package: fields },
      });
    },
    declarations: {
      where(filter) {
        const keys = Object.keys(filter ?? {});
        const [key] = keys;
        if (keys.length !== 1 || !["ids", "parent", "name"].includes(key))
          throw TypeError("Expected one declaration filter (ids, parent or name)");
        let value = filter[key];
        if (key === "name") {
          if (typeof value !== "string" || !value) throw TypeError("Expected a declaration name");
        } else {
          if (key === "parent" && typeof value === "string") value = [value];
          if (!strings(value) || value.some((id) => !id)) throw TypeError("Expected declaration IDs");
        }
        return {
          select(fields) {
            validate(fields, declaration, "declarations.");
            return structuredClone({
              selection: true,
              ...target,
              declarations: { [key]: value },
              fields: { declarations: fields },
            });
          },
        };
      },
    },
    exports: {
      ...selection({}),
      where(filter) {
        if (
          !filter ||
          !Object.keys(filter).length ||
          Object.keys(filter).some((k) => !["path", "symbolId", "parent", "ids"].includes(k)) ||
          (Object.hasOwn(filter, "ids") && (!strings(filter.ids) || filter.ids.some((id) => !id))) ||
          (Object.hasOwn(filter, "path") && !strings(filter.path)) ||
          (Object.hasOwn(filter, "parent") && !strings(filter.parent)) ||
          (Object.hasOwn(filter, "symbolId") && typeof filter.symbolId !== "string")
        )
          throw TypeError("Expected path or parent segments, declaration IDs, or a symbolId");
        return selection(filter);
      },
    },
  };
}
function strings(value) {
  return Array.isArray(value) && Array.from(value).every((item) => typeof item === "string");
}

export function validateQuery(query) {
  const { coordinate, entryPoint, conditions, fields } = query;
  const pkg = packageQuery(coordinate, { path: entryPoint, conditions });
  const keys = ["path", "parent", "symbolId", "ids"].filter((key) => Object.hasOwn(query, key));
  if (Object.hasOwn(fields, "package")) {
    if (
      keys.length ||
      query.declarations ||
      Object.keys(fields).length !== 1 ||
      typeof query.allEntries !== "boolean"
    )
      throw TypeError("Invalid package selection");
    return (query.allEntries ? packageQuery(coordinate) : pkg).select(fields.package);
  }
  if (Object.hasOwn(query, "declarations")) {
    if (keys.length || Object.keys(fields).length !== 1) throw TypeError("Invalid declaration selection");
    return pkg.declarations.where(query.declarations).select(fields.declarations);
  }
  const filters = Object.fromEntries(keys.map((key) => [key, query[key]]));
  return (keys.length ? pkg.exports.where(filters) : pkg.exports).select(fields);
}
