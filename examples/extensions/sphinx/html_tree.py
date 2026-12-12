from dataclasses import dataclass, field
from html.parser import HTMLParser


@dataclass
class Element:
    tag: str
    attributes: dict = field(default_factory=dict)
    children: list = field(default_factory=list)

    def classes(self):
        return self.attributes.get("class", "").split()

    def elements(self, tag=None):
        for child in self.children:
            if isinstance(child, Element) and (tag is None or child.tag == tag):
                yield child

    def walk(self, tag):
        for child in self.elements():
            if child.tag == tag:
                yield child
            yield from child.walk(tag)

    def text(self):
        return "".join(child.text() if isinstance(child, Element) else child for child in self.children)


class DocumentParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.document = Element("document")
        self.stack = [self.document]

    def handle_starttag(self, tag, attrs):
        child = Element(tag, {name: value or "" for name, value in attrs})
        self.stack[-1].children.append(child)
        if tag not in {"area", "base", "br", "col", "embed", "hr", "img", "input",
                       "link", "meta", "param", "source", "track", "wbr"}:
            self.stack.append(child)

    def handle_startendtag(self, tag, attrs):
        self.stack[-1].children.append(Element(tag, dict(attrs)))

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, 0, -1):
            if self.stack[index].tag == tag:
                del self.stack[index:]
                break

    def handle_data(self, data):
        self.stack[-1].children.append(data)
