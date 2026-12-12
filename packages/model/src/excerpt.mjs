// Recognize paths in authored snippets. Offsets in the interchange model are UTF-8 bytes.
const paths =
  /[$_\p{XID_Start}][$_\p{XID_Continue}]*(?:(?:::|\.)[$_\p{XID_Start}][$_\p{XID_Continue}]*)*/uy;
const encoder = new TextEncoder();

function quotedEnd(text, start, delimiter) {
  let i = start + delimiter.length;
  while (i < text.length) {
    if (text.startsWith(delimiter, i)) return i + delimiter.length;
    i += text[i] === "\\" ? 2 : 1;
  }
  return text.length;
}

export function parseExcerpt(text, { language = "" } = {}) {
  const rust = /^(rust|rs)$/i.test(language);
  const python = /^(python|py|pyi)$/i.test(language);
  const ascii = !/[^\x00-\x7f]/.test(text);
  const result = [];
  let offset = 0,
    previous = 0;
  for (let i = 0; i < text.length;) {
    if ((python && text[i] === "#") || (!python && text.startsWith("//", i))) {
      const end = text.indexOf("\n", i);
      i = end === -1 ? text.length : end + 1;
    } else if (!python && text.startsWith("/*", i)) {
      let depth = 1;
      i += 2;
      while (i < text.length && depth) {
        if (text.startsWith("*/", i)) {
          depth--;
          i += 2;
        } else if (rust && text.startsWith("/*", i)) {
          depth++;
          i += 2;
        } else i++;
      }
    } else if (
      rust &&
      text[i] === "r" &&
      /^r#*"/.test(text.slice(i, i + 258))
    ) {
      let quote = i + 1;
      while (text[quote] === "#") quote++;
      const end = text.indexOf('"' + text.slice(i + 1, quote), quote + 1);
      i = end < 0 ? text.length : end + quote - i;
    } else if (text[i] === '"' || text[i] === "'" || text[i] === "`") {
      const q = text[i];
      if (
        rust &&
        q === "'" &&
        text[i + 1] !== "\\" &&
        text[i + 1 + (text.codePointAt(i + 1) > 0xffff ? 2 : 1)] !== "'"
      ) {
        // A lifetime is a binding, not an exported path.
        paths.lastIndex = i + 1;
        const lifetime = paths.exec(text);
        i = lifetime ? paths.lastIndex : i + 1;
      } else {
        const triple = q.repeat(3);
        i = quotedEnd(
          text,
          i,
          python && text.startsWith(triple, i) ? triple : q,
        );
      }
    } else {
      paths.lastIndex = i;
      const match = paths.exec(text);
      if (!match) {
        i += text.codePointAt(i) > 0xffff ? 2 : 1;
        continue;
      }
      const spelling = match[0];
      const start = ascii
        ? i
        : offset + encoder.encode(text.slice(previous, i)).length;
      i = paths.lastIndex;
      previous = i;
      offset =
        start + (ascii ? spelling.length : encoder.encode(spelling).length);
      result.push({
        spelling,
        path: spelling.split(/::|\./),
        span: [start, offset],
      });
    }
  }
  return result;
}

/** Enrich raw text with a caller's lookup. Already annotated excerpts are authoritative. */
export function resolveExcerptReferences(excerpt, lookup, options) {
  if (typeof excerpt !== "string") {
    if (
      excerpt.excerpt_references ||
      excerpt.references?.some((ref) => !("spelling" in ref))
    ) {
      return {
        text: excerpt.text,
        references: excerpt.excerpt_references ?? [],
      };
    }
    return excerpt;
  }
  const references = [];
  for (const token of parseExcerpt(excerpt, options)) {
    for (const reference of lookup(token)) {
      references.push({
        spelling: token.spelling,
        span: token.span,
        reference,
      });
    }
  }
  return { text: excerpt, references };
}
