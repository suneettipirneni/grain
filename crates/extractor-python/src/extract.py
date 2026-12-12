"""Convert static Python declarations into a Grain package. Never import the input."""

import ast
import hashlib
import io
import json
import re
import sys
import textwrap
import tokenize
import zipfile
from pathlib import Path, PurePosixPath
from urllib.parse import quote

source, name, version, digest = sys.argv[1:]
source = Path(source)
MAX_SOURCE = 32 * 1024 * 1024
MAX_FILE = 2 * 1024 * 1024
FUNCTIONS = (ast.FunctionDef, ast.AsyncFunctionDef)
ALIAS = getattr(ast, "TypeAlias", ())


def sources():
    if digest and hashlib.sha256(source.read_bytes()).hexdigest() != digest:
        raise ValueError("PyPI SHA-256 mismatch")
    if source.suffix == ".whl":
        if sys.platform != "win32":
            import resource

            resource.setrlimit(resource.RLIMIT_CPU, (30, 30))
            if sys.platform.startswith("linux"):
                resource.setrlimit(resource.RLIMIT_AS, (768 << 20, 768 << 20))
        # Read members in memory. Never unpack a wheel into the filesystem.
        with zipfile.ZipFile(source) as wheel:
            total = 0
            for info in wheel.infolist():
                path = PurePosixPath(info.filename)
                if (
                    path.suffix not in (".py", ".pyi")
                    or info.file_size > MAX_FILE
                    or len(path.parts) > 64
                ):
                    continue
                total += info.file_size
                if total > MAX_SOURCE:
                    raise ValueError("Python source limit exceeded")
                if info.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
                    yield path, wheel.read(info)
        return
    if source.is_file():
        yield PurePosixPath(source.name), source.read_bytes()
        return
    root = source / "src" if (source / "src").is_dir() else source
    for path in sorted(root.rglob("*.py*")):
        if path.suffix in (".py", ".pyi") and path.is_file() and not path.is_symlink():
            yield PurePosixPath(path.relative_to(root)), path.read_bytes()


def declarations():
    modules = {}
    package_dir = source.is_dir() and any(
        (source / f"__init__.{ext}").is_file() for ext in ("py", "pyi")
    )
    for path, raw in sources():
        parts = path.with_suffix("").parts
        # PEP 561 wheels use e.g. requests-stubs/api.pyi for requests.api.
        if path.suffix == ".pyi":
            parts = tuple(part.removesuffix("-stubs") for part in parts)
        if package_dir:
            parts = (source.name.removesuffix("-stubs"),) + parts
        if not all(p.isidentifier() for p in parts) or set(parts) & {
            "test",
            "tests",
            "setup",
            "conftest",
        }:
            continue
        package = parts[-1] == "__init__"
        module = parts[:-1] if package else parts
        try:
            tree = ast.parse(raw, filename=str(path), type_comments=True)
        except (SyntaxError, ValueError, RecursionError):
            continue
        modules.setdefault(module, {})[path.suffix] = (str(path), tree, package, raw)
    return modules


def annotation(node):
    return ast.unparse(node) if node is not None else ""


def source_header(node):
    """Keep authored line breaks and defaults, excluding decorators and the body."""
    start = node.lineno - 1
    end = min(node.body[0].lineno, start + 512)
    indent = lines[start][: node.col_offset]
    header = [line.removeprefix(indent) for line in lines[start:end]]
    depth = 0
    try:
        for token in tokenize.generate_tokens(iter(header).__next__):
            if token.type != tokenize.OP:
                continue
            if token.string in ("(", "[", "{"):
                depth += 1
            elif token.string in (")", "]", "}"):
                depth -= 1
            elif token.string == ":" and not depth:
                row, column = token.end
                return "".join(header[: row - 1]) + header[row - 1][:column]
    except (tokenize.TokenError, IndentationError):
        pass
    return None


def signature(node, kind, module):
    if isinstance(node, ast.Module):
        return {"text": "import " + ".".join(module)}
    params = getattr(node, "type_params", [])
    generic = "[" + ", ".join(map(annotation, params)) + "]" if params else ""
    if isinstance(node, ast.ClassDef):
        bases = [annotation(b) for b in node.bases + node.keywords]
        return {
            "text": "class "
            + node.name
            + generic
            + ("(" + ", ".join(bases) + ")" if bases else "")
            + ":",
            "heritage": [{"kind": "Base", "type": {"text": annotation(b)}} for b in node.bases],
        }
    if kind == "type-alias" and node.value is not None:
        return {"text": annotation(node), "declared_type": {"text": annotation(node.value)}}
    if isinstance(node, (ast.Assign, ast.AnnAssign)):
        typ = annotation(node.annotation) if isinstance(node, ast.AnnAssign) else node.type_comment
        if typ:
            target = node.target if isinstance(node, ast.AnnAssign) else node.targets[0]
            return {"text": target.id + ": " + typ, "declared_type": {"text": typ}}
        return {"text": ast.unparse(node)[:500]}
    args = node.args
    prefix = "async def " if isinstance(node, ast.AsyncFunctionDef) else "def "
    sig = {"text": prefix + node.name + generic + "(" + ast.unparse(args) + ")", "parameters": []}
    if node.returns:
        ret = annotation(node.returns)
        sig.update(result=ret, result_type={"text": ret})
        sig["text"] += " -> " + ret
    sig["text"] += ":"
    positional = args.posonlyargs + args.args
    defaults = [None] * (len(positional) - len(args.defaults)) + args.defaults
    params = list(zip(positional, defaults))
    if args.vararg:
        params.append((args.vararg, None))
    params.extend(zip(args.kwonlyargs, args.kw_defaults))
    if args.kwarg:
        params.append((args.kwarg, None))
    for i, (arg, default) in enumerate(params):
        if kind in ("method", "property") and i == 0 and arg.arg in ("self", "cls"):
            continue
        stars = "*" if arg is args.vararg else "**" if arg is args.kwarg else ""
        typ = annotation(arg.annotation)
        param = {"name": stars + arg.arg, "type_text": typ}
        if typ:
            param["type"] = {"text": typ}
        if default is not None:
            param.update(optional=True, default={"text": annotation(default), "origin": "initializer"})
        sig["parameters"].append(param)
    return sig


def numpy_sections(lines):
    """Find top-level underlined headings, leaving literal examples alone."""
    start = 0
    title = None
    fence = None
    for i, line in enumerate(lines[:-1]):
        if fence:
            if line.strip().startswith(fence) and not line.strip().strip(fence[0]):
                fence = None
            continue
        marker = re.match(r"^ *(`{3,}|~{3,})", line)
        if marker:
            fence = marker[1]
        elif re.fullmatch(r"[A-Za-z][\w -]*", line) and re.fullmatch(r"-{3,}", lines[i + 1]):
            yield title, lines[start:i]
            title, start = line, i + 2
    yield title, lines[start:]


def numpy_entries(lines):
    """Each unindented declaration owns its indented paragraphs."""
    i = 0
    while i < len(lines):
        header = lines[i].strip()
        i += 1
        if not header:
            continue
        start = i
        while i < len(lines) and (not lines[i].strip() or lines[i][0].isspace()):
            i += 1
        yield header, textwrap.dedent("\n".join(lines[start:i])).strip("\n")


def numpy_doc_lines(doc, sig, params, overload):
    lines = doc.splitlines()
    if not re.search(r"(?m)^(Parameters|Returns|See Also)\n-{3,}$", doc):
        yield from lines
        return
    for title, body in numpy_sections(lines):
        if title == "Parameters" and "parameters" in sig:
            for header, description in numpy_entries(body):
                names, _, typ = header.partition(":")
                typ = typ.strip()
                for key in names.split(","):
                    key = key.strip()
                    param = params.get(key.lstrip("*"))
                    if overload and not param:
                        continue
                    if param and typ and not param["type_text"]:
                        type_name = typ.removesuffix(", optional")
                        param.update(type_text=type_name, type={"text": type_name})
                    prose = description
                    if not param and typ:
                        prose = f"`{typ}`\n\n{prose}"
                    if prose:
                        name = param["name"] if param else key
                        # Keep block syntax at the start of its own line.
                        first, *rest = prose.splitlines()
                        if first.startswith((".. ", "```", "~~~", ">>>", "- ", "* ")):
                            yield f"@param {name} -"
                            yield first
                        else:
                            yield f"@param {name} - {first}"
                        yield from rest
        elif title == "Returns" and "parameters" in sig:
            entries = list(numpy_entries(body))
            yield "@returns"
            for header, description in entries:
                named = re.fullmatch(r"(\w+)\s*:\s*(.+)", header)
                label, typ = named.groups() if named else ("", header)
                if len(entries) == 1:
                    sig.setdefault("result_type", {"text": typ})
                if len(entries) > 1 or sig["result_type"]["text"] != typ:
                    label = f"`{label}` (`{typ}`)" if label else f"`{typ}`"
                elif label:
                    label = f"`{label}`"
                if label:
                    yield label
                    yield ""
                yield from description.splitlines()
                yield ""
        elif title == "See Also":
            yield "@see"
            for header, description in numpy_entries(body):
                names, _, note = header.partition(" : ")
                references = [key.strip().strip("`") for key in names.split(",")]
                yield "- " + ", ".join(f"`{key}`" for key in references)
                for line in [note, *description.splitlines()]:
                    if line:
                        yield "  " + line
        else:
            if title:
                yield "# " + title
            yield from body


def doc_lines(lines, params, overload):
    """Normalize indented Google-style sections before handling Sphinx fields."""
    section = None
    skip = False
    for line in lines:
        if line in ("Args:", "Arguments:", "Parameters:", "Returns:") and params is not None:
            section = line
            skip = False
            continue
        if line.strip() and not line.startswith(" "):
            section = None
        if section and line.strip():
            stripped = line.lstrip()
            if section == "Returns:":
                yield ":returns: " + stripped
                section = None
            elif match := re.fullmatch(r" *(\**\w+)(?: \(([^)]+)\))?: *(.*)", line):
                key, typ, description = match.groups()
                # Implementation docs can describe parameters of other overloads.
                skip = overload and key.lstrip("*") not in params
                if skip:
                    continue
                if typ:
                    yield f":type {key}: {typ}"
                if key.lstrip("*") in params:
                    yield f":param {key}: {description}"
                else:
                    yield f"@param {key} - {description}"
            elif not skip:
                yield stripped
        else:
            yield line


def docstring(node, sig, overload=None):
    """Promote Sphinx fields to the same sections used by Grain's other adapters."""
    if isinstance(node, (ast.Assign, ast.AnnAssign, ALIAS)):
        return ""
    doc = ast.get_docstring(node) or ""
    # Relative links into a separate MkDocs site have no destination in a wheel.
    doc = re.sub(r'^!!! abstract "Usage Documentation"\n +\[.+?\]\(\.\.?/[^)]+\)\s*', "", doc)
    doc = re.sub(r"!!! (warning|note|tip) ([^\n]+)", r"**\2**", doc)
    doc = re.sub(r"(?m)^(Note|Warning|Tip):\n +(?:- )?", r"**\1** ", doc)
    doc = re.sub(r"\[(`[^`]+`)\]\[[\w.]+\]", r"\1", doc)
    doc = re.sub(
        r":(?:py:)?(?:class|func|meth|mod|attr|exc|obj|data):`~?([^`]+)`",
        lambda m: "`" + m[1].split(" <")[0] + "`",
        doc,
    )
    params = {p["name"].lstrip("*"): p for p in sig.get("parameters", [])}
    output = []
    lines = numpy_doc_lines(doc, sig, params, overload)
    for line in doc_lines(lines, params if "parameters" in sig else None, overload):
        field = re.fullmatch(r":(param|type|returns?|rtype)(?: +([^:]+))?: *(.*)", line)
        if not field:
            output.append(line)
            continue
        role, key, value = field.groups()
        names = (key or "").replace("\\", "").rsplit(" ", 1)
        param = params.get(names[-1].lstrip("*"))
        if role == "rtype" and value:
            sig.setdefault("result_type", {"text": value})
        elif role in ("return", "returns"):
            output.append("@returns " + value)
        elif param:
            type_name = value if role == "type" else names[0] if len(names) > 1 else ""
            if type_name and not param["type_text"]:
                param.update(type_text=type_name, type={"text": type_name})
            if role == "param":
                output.append("@param " + param["name"] + " - " + value)
        else:
            output.append(line)
    return "\n".join(output)


def generic_parameter(key, node):
    # Python 3.12+ declares type parameters inline. Older libraries bind them
    # using TypeVar, ParamSpec and TypeVarTuple at module scope.
    if isinstance(node, ast.Call):
        kind = annotation(node.func).split(".")[-1]
        bounds = list(node.args[1:])
        options = {kw.arg: kw.value for kw in node.keywords}
        if "bound" in options:
            bounds.append(options["bound"])
        default = options.get("default")
    else:
        kind = type(node).__name__
        bound = getattr(node, "bound", None)
        bounds = [] if bound is None else [bound]
        default = getattr(node, "default_value", None)
    item = {
        "name": key,
        "kind": kind,
        "declaration": annotation(node),
        "bounds": [{"text": annotation(b)} for b in bounds],
    }
    if default:
        item["default"] = {"text": annotation(default)}
    return item


def add(path, kind, node, parent=None, overload=None, fallback=None):
    global count
    count += 1
    if count > 30000:
        raise ValueError("Python declaration limit exceeded")
    identifier = (
        "pypi:" + name + "@" + version + "#" + "/".join(quote(p, safe="") for p in path) + ":" + kind
    )
    if overload:
        identifier += "~" + str(overload)
    sig = signature(node, kind, module)
    if isinstance(node, (*FUNCTIONS, ast.ClassDef)):
        header = source_header(node)
        if header:
            sig["text"] = header
            if isinstance(node, FUNCTIONS):
                # AST offsets are UTF-8 bytes, relative to the original lines.
                offsets = [0]
                for line in header.splitlines(keepends=True):
                    offsets.append(offsets[-1] + len(line.encode()))
                for default in node.args.defaults + node.args.kw_defaults:
                    if isinstance(default, (ast.Name, ast.Attribute)):
                        start = offsets[default.lineno - node.lineno] + default.col_offset - node.col_offset
                        value = annotation(default)
                        if header.encode()[start:].startswith(value.encode()):
                            sig.setdefault("_defaults", {})[start] = value
    sig["generics"] = [generic_parameter(p.name, p) for p in getattr(node, "type_params", [])]
    doc = docstring(node, sig)
    if not doc and fallback:
        doc = docstring(fallback, sig, overload)
    item = {
        "id": identifier,
        "name": path[-1],
        "path": path,
        "kind": kind,
        "visibility": "public",
        "release": "public",
        "signature": sig,
        "documentation": {"markdown": doc, "summary": ""},
        "source": {
            "file": filename,
            "start": [getattr(node, "lineno", 1), getattr(node, "col_offset", 0) + 1],
            "end": [getattr(node, "end_lineno", 1), getattr(node, "end_col_offset", 0) + 1],
        },
    }
    if parent:
        item["parent"] = parent
    if overload:
        item["overload"] = overload
        symbols.setdefault(path, []).append(item)
    else:
        symbols[path] = [item]
    return identifier


def decorators(node):
    return {annotation(d).split(".")[-1] for d in node.decorator_list}


def visit(body, prefix, parent=None, implementation=None):
    fallback = {
        n.name: n
        for n in getattr(implementation, "body", [])
        if isinstance(n, (*FUNCTIONS, ast.ClassDef))
    }
    variants = {}
    for node in body:
        if isinstance(node, FUNCTIONS):
            if "overload" in decorators(node):
                variants.setdefault(node.name, []).append(node)
            elif ast.get_docstring(node):
                fallback[node.name] = node
    for node in body:
        if isinstance(node, ast.If) and annotation(node.test) in (
            "TYPE_CHECKING",
            "typing.TYPE_CHECKING",
        ):
            visit(node.body, prefix, parent)
            continue
        if isinstance(node, (*FUNCTIONS, ast.ClassDef)):
            key = node.name
            kind = "class" if isinstance(node, ast.ClassDef) else "method" if parent else "function"
            if kind == "method":
                attrs = decorators(node)
                if attrs & {"setter", "deleter"}:
                    continue
                if attrs & {"property", "cached_property"}:
                    kind = "property"
        elif isinstance(node, ALIAS):
            key, kind = node.name.id, "type-alias"
        elif isinstance(node, (ast.Assign, ast.AnnAssign)):
            target = node.targets[0] if isinstance(node, ast.Assign) else node.target
            if not isinstance(target, ast.Name):
                continue
            key = target.id
            if (
                key == "__all__"
                and isinstance(node.value, (ast.List, ast.Tuple))
                and all(
                    isinstance(x, ast.Constant) and isinstance(x.value, str) for x in node.value.elts
                )
            ):
                public[prefix] = {x.value for x in node.value.elts}
            call = (
                annotation(node.value.func).split(".")[-1] if isinstance(node.value, ast.Call) else ""
            )
            if call in ("TypeVar", "ParamSpec", "TypeVarTuple"):
                typevars[prefix + (key,)] = generic_parameter(key, node.value)
                kind = "type-parameter"
            elif (
                call in ("NewType", "TypeAliasType")
                or (
                    isinstance(node, ast.AnnAssign)
                    and annotation(node.annotation).split(".")[-1] == "TypeAlias"
                )
                or (
                    isinstance(node, ast.Assign)
                    and key.lstrip("_")[:1].isupper()
                    and (
                        isinstance(node.value, ast.Subscript)
                        or isinstance(node.value, ast.BinOp)
                        and isinstance(node.value.op, ast.BitOr)
                    )
                )
            ):
                kind = "type-alias"
            else:
                kind = "constant" if key.isupper() else "property" if parent else "variable"
        elif isinstance(node, ast.Import) and not parent:
            for alias in node.names:
                parts = tuple(alias.name.split("."))
                binding = alias.asname or parts[0]
                aliases[prefix + (binding,)] = relative(parts if alias.asname else parts[:1])
            continue
        elif isinstance(node, ast.ImportFrom) and not parent:
            base = module if is_package else module[:-1]
            root = base[: len(base) - node.level + 1] if node.level else ()
            origin = root + tuple(node.module.split(".") if node.module else [])
            for alias in node.names:
                if alias.name == "*":
                    stars.setdefault(prefix, []).append(relative(origin))
                else:
                    aliases[prefix + (alias.asname or alias.name,)] = relative(origin + (alias.name,))
            continue
        else:
            continue
        if (
            key.startswith("_")
            and key not in public.get(prefix, ())
            and not (parent and key == "__init__")
            and kind not in ("type-alias", "type-parameter", "class")
        ):
            continue
        path = prefix + (key,)
        impl = fallback.get(key)
        if key in variants:
            # Only the overload signatures are callable. The implementation
            # still supplies documentation when a stub omits it.
            if node is variants[key][0]:
                for index, variant in enumerate(variants[key], 1):
                    add(path, kind, variant, parent, index, impl)
            continue
        owner = add(path, kind, node, parent, fallback=impl)
        if kind == "class":
            visit(node.body, path, owner, impl)


modules = declarations()
roots = {key[0] for key in modules if key}
primary = name.replace("-", "_")
if primary not in roots and len(roots) == 1:
    primary = next(iter(roots))


def relative(path):
    return path[1:] if path and path[0] == primary else path


count = 0
symbols, aliases, public, typevars, stars = {}, {}, {}, {}, {}
for module, files in modules.items():
    filename, tree, is_package, raw = files.get(".pyi") or files[".py"]
    encoding, _ = tokenize.detect_encoding(io.BytesIO(raw).readline)
    lines = io.TextIOWrapper(io.BytesIO(raw), encoding=encoding).readlines()
    implementation = files[".py"][1] if len(files) == 2 else None
    path = relative(module)
    if path:
        add(path, "module", tree, fallback=implementation)
    visit(tree.body, path, implementation=implementation)
del modules

# Resolve package-local wildcard imports after parsing all files. A submodule
# can define its own __all__, independent of the package's public surface.
local_names = {}
for path in (*symbols, *aliases):
    if not path[-1].startswith("_"):
        local_names.setdefault(path[:-1], set()).add(path[-1])


def expand_imports(prefix):
    for origin in stars.pop(prefix, ()):
        if origin in stars:
            expand_imports(origin)
        for key in sorted(public.get(origin, local_names.get(origin, ()))):
            if len(aliases) >= 60000:
                raise ValueError("Python import limit exceeded")
            aliases.setdefault(prefix + (key,), origin + (key,))
            local_names.setdefault(prefix, set()).add(key)


while stars:
    expand_imports(next(iter(stars)))


def visible(path):
    return all(
        key in public[path[:i]] if path[:i] in public else not key.startswith("_") or key == "__init__"
        for i, key in enumerate(path)
    )


def resolve(path):
    seen = set()
    while path not in symbols and path in aliases and path not in seen:
        seen.add(path)
        path = aliases[path]
    return symbols.get(path)


def resolve_type(scope, key, initializer=False):
    # A module alias can be the prefix of a qualified annotation, including
    # imports under TYPE_CHECKING and re-exports through a package __init__.
    local = scope + key
    prefix = aliases.get(scope + key[:1])
    if prefix is not None and scope + key[:1] not in symbols:
        origin = prefix + key[1:]
        target = resolve(origin)
        module = ".".join(origin[:-1])
        if module == "typing_extensions":
            module = "typing"
        if not target and module in STDLIB_TYPES and origin[-1] in STDLIB_TYPES[module]:
            return {
                "kind": "builtin",
                "path": list(origin),
                "url": f"https://docs.python.org/3/library/{module}.html#{module}.{origin[-1]}",
            }
    else:
        target = resolve(local) or resolve(relative(key))
    if target:
        symbol = target[0]
        if symbol["kind"] in ("class", "type-alias", "type-parameter") or (
            initializer and symbol["kind"] in ("constant", "variable") and symbol["id"] in exported
        ):
            return {"target": symbol["id"]}
    return None


# Only map explicitly imported names with known documentation anchors. Never
# import the wheel (or guess a docs URL for an arbitrary third-party module).
STDLIB_TYPES = {
    "typing": (
        "Any Annotated AsyncIterator Awaitable Callable ClassVar Concatenate Final Generic Iterable "
        "Iterator Literal Mapping NamedTuple Never NoReturn NotRequired Optional ParamSpec Protocol "
        "Required Self Sequence TypeAlias TypeGuard TypeVar TypeVarTuple TypedDict Union Unpack"
    ).split(),
    "ssl": ["SSLContext", "SSLSocket", "SSLObject", "SSLError", "TLSVersion", "VerifyMode"],
    "datetime": ["date", "datetime", "time", "timedelta", "timezone", "tzinfo"],
    "pathlib": ["Path", "PurePath", "PosixPath", "WindowsPath"],
    "collections.abc": (
        "Awaitable Callable Coroutine Iterable Iterator Generator AsyncIterable AsyncIterator "
        "AsyncGenerator Mapping MutableMapping Sequence MutableSequence Set MutableSet Collection"
    ).split(),
    "http.cookiejar": ["Cookie", "CookieJar", "CookiePolicy"],
    "decimal": ["Decimal"],
    "uuid": ["UUID"],
    "os": ["PathLike"],
    "io": ["BytesIO", "StringIO", "IOBase", "TextIOBase", "BufferedIOBase", "RawIOBase"],
}


children = {}
for path, group in symbols.items():
    if group[0].get("parent"):
        children.setdefault(path[:-1], {})[path[-1]] = group

routes = {path: group for path, group in symbols.items() if visible(path)}
for path, original in aliases.items():
    target = resolve(original)
    if target and visible(path):
        routes.setdefault(path, target)
        if target[0]["kind"] == "class":
            for child, member in children.get(tuple(target[0]["path"]), {}).items():
                routes[path + (child,)] = member


def references(text, scope, sym, defaults=None):
    refs = []
    if len(text) > 8192:
        return refs
    for match in re.finditer(r"#[^\n]*|\b[^\W\d]\w*(?:\.\w+)*", text):
        if match[0].startswith("#"):
            continue
        key = tuple(match[0].split("."))
        initializer = bool(defaults) and defaults.get(len(text[:match.start()].encode())) == match[0]
        target = resolve_type(scope, key, initializer)
        if target and target.get("target") != sym["id"]:
            start = len(text[: match.start()].encode())
            refs.append(
                {
                    "spelling": match[0],
                    "span": [start, start + len(match[0].encode())],
                    "reference": target,
                }
            )
    return refs


def link_types(path, sym):
    sig = sym["signature"]
    scope = path[:-2] if sym.get("parent") else path[:-1]
    sig["excerpt_references"] = references(sig["text"], scope, sym, sig.pop("_defaults", None))
    parts = [p["type"] for p in sig.get("parameters", []) if "type" in p]
    parts.extend(edge["type"] for edge in sig.get("heritage", []))
    parts.extend(sig[k] for k in ("result_type", "declared_type") if k in sig)
    if not sig["generics"] and sym["kind"] in ("class", "function", "method", "type-alias"):
        keys = dict.fromkeys(key for part in parts for key in re.findall(r"\b[^\W\d]\w*", part["text"]))
        for key in keys:
            var = scope + (key,)
            param = typevars.get(aliases.get(var, var))
            if param:
                # Bounds may resolve differently across modules.
                sig["generics"].append({**param, "bounds": [b.copy() for b in param["bounds"]]})
    sig["type_parameters"] = [p["name"] for p in sig["generics"]]
    for param in sig["generics"]:
        parts.extend(param["bounds"])
        if "default" in param:
            parts.append(param["default"])
    for part in parts:
        part["references"] = references(part["text"], scope, sym)


# A referenced TypedDict can live in a private module. Keep its annotated
# fields with it during public-surface trimming without adding public exports.
exported = {sym["id"] for group in routes.values() for sym in group}
items = []
for path, group in symbols.items():
    for sym in group:
        if sym["kind"] == "class" and sym["id"] not in exported:
            sym["relations"] = [
                {"kind": "member", "target": {"target": member["id"]}}
                for members in children.get(path, {}).values()
                for member in members
                if member["kind"] == "property"
            ]
        link_types(path, sym)
        items.append(sym)
exports = [
    {"path": path, "target": {"target": sym["id"]}} for path, group in routes.items() for sym in group
]
json.dump(
    {
        "id": {"ecosystem": "pypi", "name": name, "version": version},
        "language": "python",
        "symbols": items,
        "exports": exports,
    },
    sys.stdout,
)
