import json
import sys
from collections import Counter
from pathlib import Path
from urllib.parse import quote

from content import decoration, destination, render_content, signature
from html_tree import DocumentParser


def collect(page, file):
    parser = DocumentParser()
    parser.feed(file.read_text(encoding="utf-8"))
    parser.close()
    for group in parser.document.walk("dl"):
        classes = group.classes()
        if "py" not in classes:
            continue
        signatures = [term for term in group.elements("dt") if "sig" in term.classes()]
        description = next(group.elements("dd"), None)
        anchor = next((item.attributes["id"] for item in signatures if item.attributes.get("id")), None)
        if not anchor or not signatures:
            continue
        blocks = render_content(description, page)[0]["children"] if description else []
        blocks = [block for block in blocks if block["kind"] != "text" or block["text"].strip()]
        paragraphs = list(description.elements("p")) if description else []
        summary = paragraphs[0].text().strip() if paragraphs else ""
        docs = {
            "markdown": "\n\n".join(p.text().strip() for p in paragraphs),
            "summary": summary,
            "content": blocks,
        }
        source = next((url for item in signatures for link in item.walk("a")
                       if decoration(link) and link.text().strip() == "[source]"
                       and (url := destination(page, link.attributes.get("href")))), None)
        kind = next((value for value in classes if value != "py"), "declaration")
        for term in signatures:
            yield (anchor, kind, signature(term, page), docs, page + "#" + anchor, source)


def references(value):
    if isinstance(value, dict):
        if "reference" in value:
            yield value["reference"]
        for child in value.values():
            yield from references(child)
    elif isinstance(value, list):
        for child in value:
            yield from references(child)


def extract(request):
    if request["protocol_version"] != 1 or request["model_format_version"] != 1:
        raise ValueError("Expected Graindoc protocol 1 and model format 1")
    root = Path(request["root"])
    options = request["options"]
    package = {"ecosystem": "pypi", "name": options["name"], "version": options["version"]}
    coordinate = f"pypi:{package['name']}@{package['version']}"
    entries = [entry for path, page in options["pages"].items() for entry in collect(page, root / path)]
    counts = Counter((anchor, kind) for anchor, kind, *_ in entries)
    positions = Counter()
    primary = {}
    routes = {}
    symbols = []
    for anchor, kind, excerpt, docs, url, source in entries:
        key = (anchor, kind)
        positions[key] += 1
        path = anchor.split(".")
        identifier = coordinate + "#" + "/".join(quote(part, safe="") for part in path) + ":" + kind
        if counts[key] > 1:
            identifier += f"~{positions[key]}"
        primary.setdefault(anchor, identifier)
        routes.setdefault(url, identifier)
        native = {"url": url}
        if source:
            native["source_url"] = source
        symbol = {
            "id": identifier, "name": path[-1], "kind": kind, "path": path,
            "visibility": "public", "release": "public", "signature": excerpt,
            "documentation": docs, "extensions": {"sphinx": native},
        }
        if counts[key] > 1:
            symbol["overload"] = positions[key]
        symbols.append(symbol)
    if not symbols:
        raise ValueError("No Sphinx Python-domain declarations were found in the supplied pages")
    for symbol in symbols:
        parent = ".".join(symbol["path"][:-1])
        if parent in primary:
            symbol["parent"] = primary[parent]
        for reference in references(symbol):
            if target := routes.get(reference.get("url")):
                reference["target"] = target
    exports = []
    for symbol in symbols:
        target = {"target": symbol["id"]}
        if "overload" in symbol:
            target["overload"] = symbol["overload"]
        exports.append({"path": symbol["path"], "target": target})
    return {
        "protocol_version": 1,
        "model": {"format_version": 1, "packages": [{
            "id": package, "language": "python", "symbols": symbols,
            "exports": exports,
        }]},
    }


if __name__ == "__main__":
    json.dump(extract(json.load(sys.stdin)), sys.stdout)
