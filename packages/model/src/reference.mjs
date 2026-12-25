// The package delimiter belongs to the grammar, never to a quoted member.
const coordinate = /^(?:([a-z][a-z0-9-]*):)?((?:@[\w~-][\w.~-]*\/)?[\w~-][\w.~-]*)(?:@([\w!+~-][\w.!+~-]*))?(#|$)/;
const aliases = new Map([["pnpm", "npm"], ["uv", "pypi"]]);
// Reserve prefix disambiguators for Rust. Otherwise mitt@3.0.1 would silently
// turn into a local symbol with kind "mitt". Other kinds use (name:kind).
const rustKinds = new Set([
  "struct", "enum", "trait", "union", "mod", "module", "const", "constant", "static",
  "fn", "function", "method", "derive", "macro", "prim", "primitive", "ty", "type", "value",
]);
const bare = /^[\p{L}\p{N}_$=\-][\p{L}\p{N}\p{M}_$=\-]*$/u;

function invalid() {
  throw new TypeError("Invalid Grain reference");
}

function validateName(name) {
  if (typeof name !== "string" || !name || /[\p{Cc}\p{Cs}]/u.test(name)) invalid();
}

function literal(name) {
  validateName(name);
  return bare.test(name) ? name : JSON.stringify(name);
}

function readPackage(text) {
  const match = coordinate.exec(text);
  if (!match) return;
  const [prefix, registry, name, version, hash] = match;
  const ecosystem = aliases.get(registry) ?? registry;
  // Without #, a bare name is local and a custom prefix could be a URL scheme.
  if (!hash && !["npm", "cargo", "pypi"].includes(ecosystem)) return;
  if (["javascript", "data", "vbscript", "file", "mailto", "http", "https"].includes(ecosystem)) invalid();
  const pkg = { name };
  if (ecosystem) pkg.ecosystem = ecosystem;
  if (version) pkg.version = version;
  return { pkg, rest: text.slice(prefix.length) };
}

function readPath(text) {
  const path = [];
  let kind, overload, separator;
  const prefix = /^([a-z]+)@(?=[\p{L}_"])/u.exec(text);
  if (prefix && !rustKinds.has(prefix[1])) invalid();
  if (prefix) kind = prefix[1];
  let offset = prefix?.[0].length ?? 0;
  // Sticky matching consumes one complete member at the current position.
  // Delimiters inside a JSON string are literal, including #, :: and periods.
  const member = /("(?:[^"\\]|\\.)*"|[\p{L}\p{N}_$=\-][\p{L}\p{N}\p{M}_$=\-]*)/uy;
  const selector = /:([a-zA-Z_][\w-]*|[1-9][0-9]*)\)/y;
  while (true) {
    const selected = text[offset] === "(";
    member.lastIndex = selected ? offset + 1 : offset;
    const match = member.exec(text);
    if (!match) invalid();
    const token = match[0];
    const name = token.startsWith('"') ? JSON.parse(token) : token;
    validateName(name);
    path.push(name);
    offset = member.lastIndex;
    if (selected) {
      selector.lastIndex = offset;
      const suffix = selector.exec(text);
      if (!suffix || selector.lastIndex !== text.length || kind) invalid();
      if (/^[0-9]/.test(suffix[1])) {
        overload = Number(suffix[1]);
        if (overload > 0xffffffff) invalid();
      } else kind = suffix[1];
      break;
    }
    if (offset === text.length || (offset + 2 === text.length && text.endsWith("()"))) break;
    // A mixed path is ambiguous across extractors. Quote literal punctuation.
    separator ??= text[offset] === "." ? "." : "::";
    if (!text.startsWith(separator, offset)) invalid();
    offset += separator.length;
  }
  return { path, kind, overload };
}

function parse(text, base) {
  if (typeof text !== "string" || /[\p{Cc}\p{Cs}]/u.test(text)) invalid();
  text = text.trim();
  if (text.startsWith("`") && text.endsWith("`")) text = text.slice(1, -1);
  const source = readPackage(text);
  const rest = source?.rest ?? text;
  const root = /^(?:crate)?::/.exec(rest);
  const parts = source && !rest ? { path: [] } : readPath(rest.slice(root?.[0].length));
  const pkg = source?.pkg ?? base?.package;
  if (base && !source && !root) parts.path = [...base.path, ...parts.path];
  return { ...parts, package: pkg, absolute: Boolean(pkg || root || base?.absolute) };
}

function format(ref, path, selector) {
  const pkg = ref.package;
  let prefix = ref.absolute ? "::" : "";
  if (pkg) {
    prefix = (pkg.ecosystem ? pkg.ecosystem + ":" : "") + pkg.name + (pkg.version ? "@" + pkg.version : "") + "#";
  }
  const parts = path.map(literal);
  // cargo:pkg#crate::X resets to the root, so protect a literal first "crate".
  if (pkg?.ecosystem === "cargo" && parts.length > 1 && parts[0] === "crate") parts[0] = '"crate"';
  if (selector !== undefined) parts[parts.length - 1] = "(" + parts.at(-1) + ":" + selector + ")";
  return prefix + parts.join(prefix === "::" || pkg?.ecosystem === "cargo" ? "::" : ".");
}

export class Reference {
  constructor(input, base) {
    if (typeof base === "string") base = new Reference(base);
    if (base !== undefined && !(base instanceof Reference)) invalid();
    let ref;
    try {
      ref = parse(input, base);
    } catch (error) {
      if (error instanceof SyntaxError) invalid();
      throw error;
    }
    this.package = ref.package && Object.freeze(ref.package);
    this.path = Object.freeze(ref.path);
    this.absolute = ref.absolute;
    this.kind = ref.kind;
    this.overload = ref.overload;
    Object.freeze(this);
  }

  static parse(input, base) {
    try {
      return new Reference(input, base);
    } catch (error) {
      if (error instanceof TypeError) return null;
      throw error;
    }
  }

  static canParse(input, base) {
    return Reference.parse(input, base) !== null;
  }

  get parent() {
    if (!this.path.length || (!this.package && this.path.length === 1)) return null;
    return new Reference(format(this, this.path.slice(0, -1)));
  }

  child(name) {
    return new Reference(literal(name), this);
  }

  toString() {
    return format(this, this.path, this.kind ?? this.overload);
  }

  toJSON() {
    return this.toString();
  }

  toReference(entryPoint) {
    const result = { path: [...this.path] };
    if (this.package) result.package = { ...this.package };
    if (this.absolute) result.absolute = true;
    if (this.kind) result.kind = this.kind;
    if (this.overload) result.overload = this.overload;
    if (entryPoint !== undefined) {
      if (typeof entryPoint?.path !== "string" || !entryPoint.path) throw new TypeError("Invalid entry path");
      const { path, conditions } = entryPoint;
      result.entry_point = { path };
      if (conditions !== undefined) {
        if (!Array.isArray(conditions)) throw new TypeError("Invalid entry conditions");
        const copy = [...conditions];
        if (copy.some(value => typeof value !== "string")) throw new TypeError("Invalid entry conditions");
        result.entry_point.conditions = copy;
      }
    }
    return result;
  }
}
