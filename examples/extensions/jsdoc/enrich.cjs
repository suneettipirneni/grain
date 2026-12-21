const fs = require("node:fs");
const path = require("node:path");

const request = JSON.parse(fs.readFileSync(0, "utf8"));
if (request.protocol_version !== 1 || request.model_format_version !== 1) {
  throw new Error("Expected Grain protocol 1 and model format 1");
}
const { model: input, package: coordinate, source, typescript } = request.options;
const edits = new Map();
const model = request.documentation_only ?? request.model ?? JSON.parse(fs.readFileSync(path.resolve(request.root, input), "utf8"));
const pkg = model.packages.find(item => `${item.id.ecosystem}:${item.id.name}@${item.id.version}` === coordinate);
if (!pkg) throw new Error(`The model does not contain ${coordinate}`);
const compiler = path.resolve(request.root, typescript);
const manifest = path.join(compiler, "package.json");
const compilerExports = fs.existsSync(manifest) && require(manifest).exports;
function loadCompilerExport(key) {
  const target = compilerExports[key];
  return require(path.resolve(compiler, typeof target === "string" ? target : target.default));
}
const native = compilerExports?.["./sync"]
  ? new (loadCompilerExport("./sync").API)()
  : undefined;
const ts = native ? loadCompilerExport("./ast") : require(compiler);
const sourceRoot = path.resolve(request.root, source);
const symbols = new Map(pkg.symbols.map(symbol => [symbol.id, symbol]));
const events = new Map();
const declarations = new Map();
for (const symbol of pkg.symbols) {
  if (["class", "constructor", "method", "property"].includes(symbol.kind) && !symbol.documentation.summary) {
    const name = symbol.path.join(".");
    if (!declarations.has(name)) declarations.set(name, []);
    declarations.get(name).push(symbol);
  }
  for (const edge of symbol.relations ?? []) {
    const target = symbols.get(edge.target.target);
    if (edge.kind === "emits" && target && !target.documentation.summary) {
      const name = `${symbol.path.join(".")}#${target.name}`;
      if (!events.has(name)) events.set(name, new Set());
      events.get(name).add(target);
    }
  }
}

function comment(value) {
  return typeof value === "string" ? value : value?.map(part => part.text ?? "").join("") ?? "";
}

function paragraphs(markdown) {
  return markdown.split(/\n\s*\n/).filter(Boolean).map(text => ({
    kind: "paragraph", children: [{ kind: "text", text }],
  }));
}

function declarationNames(node) {
  if (ts.isClassDeclaration(node)) return node.name?.text;
  if (!node.parent || !ts.isClassDeclaration(node.parent) || !node.parent.name) return undefined;
  const name = ts.isConstructorDeclaration(node) ? "constructor" : node.name?.text;
  return name && `${node.parent.name.text}.${name}`;
}

function sections(doc, syntax) {
  return (doc.tags ?? []).flatMap(tag => {
    const markdown = comment(tag.comment).trim();
    if (ts.isJSDocParameterTag(tag)) return [{ kind: "param", name: tag.name.getText(syntax), markdown }];
    if (ts.isJSDocReturnTag(tag)) return [{ kind: "returns", markdown }];
    if (tag.tagName.text === "example") return [{ kind: "example", markdown }];
    return [];
  });
}

function enrich(target, doc, syntax, file) {
  const markdown = comment(doc.comment).trim();
  const related = sections(doc, syntax);
  const content = related.map(section => {
    const attributes = { role: section.kind };
    if (section.name) attributes.name = section.name;
    const children = section.kind === "example"
      ? [{ kind: "code-block", text: section.markdown, attributes: { language: "javascript" } }]
      : paragraphs(section.markdown);
    return { kind: "section", attributes, children };
  });
  target.documentation = {
    ...target.documentation,
    markdown,
    summary: markdown.split(/\n\s*\n/, 1)[0],
    sections: related,
    content: [...paragraphs(markdown), ...content],
  };
  if (request.documentation_only) edits.set(target.id, target);
  target.extensions ??= {};
  target.extensions.jsdoc = {
    source: {
      file: path.relative(sourceRoot, file).split(path.sep).join("/"),
      line: syntax.getLineAndCharacterOfPosition(doc.getStart(syntax)).line + 1,
    },
  };
}

function visitSources(directory) {
  for (const item of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = path.join(directory, item.name);
    if (item.isDirectory()) visitSources(file);
    else if (item.isFile() && /\.[cm]?js$/.test(item.name)) readSource(file);
  }
}

function readSource(file) {
  const text = fs.readFileSync(file, "utf8");
  const retained = native?.createSourceFile(file, text);
  const syntax = retained?.sourceFile ?? ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  function visit(node) {
    for (const doc of node.jsDoc ?? []) {
      const marker = doc.tags?.find(tag => tag.tagName.text === "event");
      const event = marker && comment(marker.comment).trim().split(/\s+/)[0];
      if (!comment(doc.comment).trim()) continue;
      if (event) {
        for (const target of events.get(event) ?? []) enrich(target, doc, syntax, file);
        events.delete(event);
      } else {
        const name = declarationNames(node);
        for (const target of declarations.get(name) ?? []) enrich(target, doc, syntax, file);
        declarations.delete(name);
      }
    }
    if (native) node.forEachChild(visit);
    else ts.forEachChild(node, visit);
  }
  try {
    visit(syntax);
  } finally {
    retained?.dispose();
  }
}

try {
  visitSources(sourceRoot);
} finally {
  native?.close();
}
const result = request.documentation_only
  ? { edits: Array.from(edits.values(), ({ id, documentation, extensions }) => ({ id, documentation, extensions })) }
  : { model };
process.stdout.write(JSON.stringify({ protocol_version: 1, ...result }));
