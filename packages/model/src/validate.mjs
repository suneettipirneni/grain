const ecosystem = value => typeof value === "string" && /^[a-z][a-z0-9-]*$/.test(value);
const releases = new Set(["internal", "alpha", "beta", "public"]);
const visibility = new Set(["private", "package", "protected", "public"]);
const severity = new Set(["info", "warning", "error"]);

const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const string = value => typeof value === "string";
const boolean = value => typeof value === "boolean";
const number = value => Number.isSafeInteger(value) && value >= 0;
const anyOf = values => value => values.has(value);
const optional = check => value => value === undefined || check(value);
const nullable = check => value => value === null || check(value);
const list = check => value => Array.isArray(value) && value.every(check);
function record(fields) {
  const entries = Object.entries(fields);
  return value => {
    if (!object(value)) return false;
    for (const [name, check] of entries) {
      if (!check(value[name])) return false;
    }
    return true;
  };
}

export const packageId = record({ ecosystem: ecosystem, name: string, version: string });
const packageSelector = record({
  ecosystem: optional(ecosystem), name: string, version: optional(string),
});
const names = list(string);
export const entryPoint = record({ path: string, conditions: optional(names) });
const reference = record({
  entry_point: optional(entryPoint),
  package: optional(packageSelector), path: optional(names),
  kind: optional(string), overload: optional(number), target: optional(string),
  url: optional(string), link_url: optional(string), absolute: optional(boolean),
});
const point = value => Array.isArray(value) && value.length === 2 && number(value[0]) && number(value[1]);
const source = record({ file: string, start: point, end: point, url: optional(string) });
const section = record({ kind: string, name: optional(string), markdown: string });
const link = record({ label: string, reference, private: optional(boolean) });
const docNode = record({
  kind: string, text: optional(string), children: optional(list(value => docNode(value))),
  reference: optional(reference), attributes: optional(object),
});
const documentation = record({
  markdown: string, summary: string, modifiers: optional(names), sections: optional(list(section)), links: optional(list(link)),
  content: optional(list(docNode)),
  inherit: optional(reference),
  authored: optional(value => documentation(value)),
});
const span = value => point(value) && value[1] > value[0];
const typeReference = record({ spelling: string, span: optional(span), reference });
const typeExpression = record({ text: string, references: optional(list(typeReference)) });
const generic = record({
  name: string, kind: string, declaration: string, binding: optional(string),
  bounds: optional(list(typeExpression)), default: optional(typeExpression),
});
const heritage = record({ kind: string, type: typeExpression });
const defaultValue = record({ text: string, origin: string });
const parameter = record({
  name: string, type_text: string, type: optional(typeExpression), optional: optional(boolean), variadic: optional(boolean),
  default: optional(defaultValue),
});
const signature = record({
  excerpt_references: optional(list(typeReference)),
  text: string, parameters: optional(list(parameter)), type_parameters: optional(names),
  result: optional(string), result_type: optional(typeExpression), declared_type: optional(typeExpression),
  generics: optional(list(generic)), constraints: optional(list(typeExpression)), heritage: optional(list(heritage)),
  references: optional(list(reference)),
});
const relation = record({ kind: string, target: reference });
const inheritedMember = record({ target: reference, signature: optional(signature) });
const event = record({ name: string, target: optional(reference), parameters: optional(list(parameter)) });
const deprecation = record({ since: nullable(string), note: nullable(string) });

export const symbolSummary = record({
  id: string, name: string, kind: string, path: names, parent: optional(string),
  visibility: anyOf(visibility), release: anyOf(releases), hidden: optional(boolean),
  overload: optional(number), chunk: number,
});

export const symbol = record({
  id: string, name: string, kind: string, path: names, parent: optional(string),
  visibility: anyOf(visibility), release: anyOf(releases), hidden: optional(boolean),
  overload: optional(number), signature, documentation, deprecation: optional(deprecation),
  source: optional(source), relations: optional(list(relation)), extensions: optional(object),
  inherited_members: optional(list(inheritedMember)), events: optional(list(event)),
});
export const apiExport = record({
  entry_point: optional(entryPoint),
  path: names, target: reference, type_only: optional(boolean), glob: optional(boolean),
  generated: optional(boolean), release: optional(anyOf(releases)), documentation: optional(documentation),
});
export const diagnostic = record({
  code: string, severity: anyOf(severity), message: string, symbol: optional(string), source: optional(source),
});
