import ast
import json
import sys
from pathlib import Path
from urllib.parse import quote


def extract(path, package):
    source = path.read_text(encoding="utf-8")
    syntax = ast.parse(source, filename=str(path))
    declarations = [
        node for node in syntax.body
        if isinstance(node, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef))
        and not node.name.startswith("_")
    ]
    if len({node.name for node in declarations}) != len(declarations):
        raise ValueError("this example expects one declaration per public name")

    coordinate = f"{package['ecosystem']}:{package['name']}@{package['version']}"
    def kind(node):
        return "class" if isinstance(node, ast.ClassDef) else "function"

    ids = {node.name: f"{coordinate}#{quote(node.name, safe='')}:{kind(node)}" for node in declarations}
    utf8 = source.encode("utf-8")
    line_starts = [0]
    for line in utf8.split(b"\n"):
        line_starts.append(line_starts[-1] + len(line) + 1)

    def byte_range(node):
        return (line_starts[node.lineno - 1] + node.col_offset,
                line_starts[node.end_lineno - 1] + node.end_col_offset)

    def type_expression(annotation):
        start, end = byte_range(annotation)
        references = []
        for name in ast.walk(annotation):
            if isinstance(name, ast.Name) and name.id in ids:
                left, right = byte_range(name)
                references.append({
                    "spelling": utf8[left:right].decode("utf-8"),
                    "span": [left - start, right - start],
                    "reference": {"target": ids[name.id]},
                })
        references.sort(key=lambda link: link["span"])
        return {"text": utf8[start:end].decode("utf-8"), "references": references}

    symbols = []
    for node in declarations:
        if isinstance(node, ast.ClassDef):
            signature = {"text": f"class {node.name}"}
        else:
            prefix = "async def" if isinstance(node, ast.AsyncFunctionDef) else "def"
            signature = {"text": f"{prefix} {node.name}({ast.unparse(node.args)})"}
            if node.returns is not None:
                result = type_expression(node.returns)
                signature["text"] += f" -> {result['text']}"
                signature["result_type"] = result
        markdown = ast.get_docstring(node) or ""
        symbols.append({
            "id": ids[node.name], "name": node.name, "kind": kind(node), "path": [node.name],
            "visibility": "public", "release": "public", "signature": signature,
            "documentation": {"markdown": markdown, "summary": markdown.split("\n\n", 1)[0]},
            "source": {
                "file": path.as_posix(),
                "start": [node.lineno, node.col_offset + 1],
                "end": [node.end_lineno, node.end_col_offset + 1],
            },
        })
    return {
        "id": package, "language": "python", "symbols": symbols,
        "exports": [{"path": symbol["path"], "target": {"target": symbol["id"]}} for symbol in symbols],
    }


def main():
    request = json.load(sys.stdin)
    if request["protocol_version"] != 1 or request["model_format_version"] != 1:
        raise ValueError("this extension supports Graindoc protocol 1 and model format 1")
    options = request["options"]
    root = Path(request["root"])
    path = (root / options["entry"]).resolve().relative_to(root)
    package = {"ecosystem": "pypi", "name": options["name"], "version": options["version"]}
    output = {
        "protocol_version": 1,
        "model": {"format_version": 1, "packages": [extract(path, package)]},
    }
    json.dump(output, sys.stdout)


if __name__ == "__main__":
    main()
