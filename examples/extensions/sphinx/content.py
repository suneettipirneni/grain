from urllib.parse import urljoin, urlsplit

from html_tree import Element


def node(kind, **fields):
    return {"kind": kind, **fields}


def destination(page, href):
    if not href:
        return None
    url = urljoin(page, href)
    return url if urlsplit(url).scheme in {"http", "https"} else None


def decoration(element):
    classes = set(element.classes())
    if "headerlink" in classes or "viewcode-link" in classes:
        return True
    return element.tag == "a" and element.text().strip() in {"[source]", "¶"}


def render_content(element, page):
    if isinstance(element, str):
        return [node("text", text=element)] if element else []
    if element.tag in {"script", "style"} or decoration(element):
        return []
    if element.tag == "dl" and "py" in element.classes():
        return []
    if element.tag == "pre":
        return [node("code-block", text=element.text())]
    if element.tag == "img" and (url := destination(page, element.attributes.get("src"))):
        return [node("image", attributes={"url": url}, children=[
            node("text", text=element.attributes.get("alt", "")),
        ])]
    children = [node for child in element.children for node in render_content(child, page)]
    classes = set(element.classes())
    versions = classes.intersection({"versionadded", "versionchanged", "deprecated", "versionremoved"})
    if versions or "admonition" in classes:
        role = next(iter(sorted(versions)), "note")
        if role == "note":
            title = next((child.text() for child in element.elements() if "admonition-title" in child.classes()), None)
            if title:
                return [node("admonition", children=children, attributes={"role": ""})]
        return [node("admonition", children=children, attributes={"role": role})]
    mapped = {
        "p": "paragraph", "ul": "list", "ol": "ordered-list", "li": "list-item",
        "strong": "strong", "b": "strong", "em": "emphasis", "i": "emphasis",
        "code": "code", "blockquote": "blockquote", "dl": "definition-list",
        "dt": "definition-term", "dd": "definition", "table": "table",
        "thead": "table-head", "tr": "table-row", "td": "table-cell", "th": "table-cell",
        "br": "hard-break", "hr": "rule",
    }
    if element.tag == "a" and (url := destination(page, element.attributes.get("href"))):
        return [node("link", children=children, reference={"url": url})]
    if element.tag == "div" and "highlight" in classes:
        return children
    kind = mapped.get(element.tag)
    return [node(kind, children=children)] if kind else children


def signature(element, page):
    fragments = []
    links = []
    length = 0

    def append(child):
        nonlocal length
        if isinstance(child, str):
            fragments.append(child)
            length += len(child.encode("utf-8"))
            return
        if decoration(child):
            return
        start = length
        for item in child.children:
            append(item)
        if child.tag == "a" and start < length:
            url = destination(page, child.attributes.get("href"))
            if url:
                links.append({"spelling": child.text(), "span": [start, length], "reference": {"url": url}})

    append(element)
    raw = "".join(fragments)
    text = raw.strip()
    leading = len(raw[:len(raw) - len(raw.lstrip())].encode("utf-8"))
    size = len(text.encode("utf-8"))
    for link in links:
        link["span"] = [position - leading for position in link["span"]]
    return {
        "text": text,
        "excerpt_references": [link for link in links if 0 <= link["span"][0] < link["span"][1] <= size],
    }
