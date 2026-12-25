// Fields describe data only. Application-specific layout, labels and URLs stay outside AQL.
const declaration = {
  id: true,
  name: true,
  kind: true,
  path: true,
  parent: true,
  overload: true,
  signature: {
    text: true,
    result: true,
    type_parameters: true,
    parameters: { name: true, type_text: true, optional: true, variadic: true },
    excerpt_references: true,
  },
  documentation: { summary: true, markdown: true, content: true },
  source: { file: true, start: true, end: true, url: true },
  deprecation: { note: true, since: true },
  relations: true,
  inherited_members: true,
  events: true,
};
const schema = { symbolId: true, entryPoint: true, conditions: true, path: true, declarations: declaration };

function validate(fields, shape, prefix = "") {
  if (!fields || typeof fields !== "object" || Array.isArray(fields) || !Object.keys(fields).length)
    throw TypeError("Select at least one field under " + (prefix || "exports"));
  for (const [name, value] of Object.entries(fields)) {
    if (!Object.hasOwn(shape, name)) throw TypeError("Unknown field " + prefix + name);
    if (shape[name] === true) {
      if (value !== true) throw TypeError("Expected true for " + prefix + name);
    } else validate(value, shape[name], prefix + name + ".");
  }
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

export function packageQuery(spec, entry = ".") {
  const point = typeof entry === "string" ? { path: entry } : entry;
  if (
    !point?.path ||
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
    exports: {
      ...selection({}),
      where(filter) {
        if (
          !filter ||
          !Object.keys(filter).length ||
          Object.keys(filter).some((k) => !["path", "symbolId", "parent"].includes(k)) ||
          (Object.hasOwn(filter, "path") && !strings(filter.path)) ||
          (Object.hasOwn(filter, "parent") && !strings(filter.parent)) ||
          (Object.hasOwn(filter, "symbolId") && typeof filter.symbolId !== "string")
        )
          throw TypeError("Expected path or parent segments, or a symbolId");
        return selection(filter);
      },
    },
  };
}
function strings(value) {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

export function validateQuery(query) {
  const { coordinate, entryPoint, conditions, fields } = query;
  const source = packageQuery(coordinate, { path: entryPoint, conditions }).exports;
  const filters = Object.fromEntries(
    ["path", "parent", "symbolId"].filter((key) => Object.hasOwn(query, key)).map((key) => [key, query[key]]),
  );
  return (Object.keys(filters).length ? source.where(filters) : source).select(fields);
}
