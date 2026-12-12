// Grain records UTF-8 byte ranges, including when callers use JavaScript strings.
export function resolveType(expression, symbolFor) {
  const bytes = new TextEncoder().encode(expression.text);
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const groups = new Map();
  const unpositioned = [];
  const slice = (start, end) => decoder.decode(bytes.subarray(start, end));

  for (const reference of expression.references ?? []) {
    const target = { ...reference, symbol: symbolFor(reference.reference.target) };
    const span = reference.span;
    if (!Array.isArray(span) || span.length !== 2 || !matches(span, reference.spelling)) {
      unpositioned.push(target);
      continue;
    }
    const key = span.join(":");
    if (groups.has(key)) groups.get(key).targets.push(target);
    else groups.set(key, { start: span[0], end: span[1], targets: [target] });
  }

  const parts = [];
  let cursor = 0;
  for (const group of [...groups.values()].sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (group.start < cursor) {
      unpositioned.push(...group.targets);
      continue;
    }
    if (cursor < group.start) parts.push({ text: slice(cursor, group.start), targets: [] });
    parts.push({ text: slice(group.start, group.end), targets: group.targets });
    cursor = group.end;
  }
  if (cursor < bytes.length) parts.push({ text: slice(cursor, bytes.length), targets: [] });
  return { parts, unpositioned };

  function matches([start, end], spelling) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end > bytes.length || end <= start) return false;
    try {
      return slice(start, end) === spelling;
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      return false;
    }
  }
}
