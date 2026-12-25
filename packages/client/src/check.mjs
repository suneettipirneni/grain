// The file adapter covers literal Grain references, not computed JSX or general code analysis.
export function references(file, text) {
  const entries = [];
  let fence;
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    const mark = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
    if (mark) {
      if (!fence) fence = mark;
      else if (mark[0] === fence[0] && mark.length >= fence.length) fence = undefined;
      continue;
    }
    if (fence) continue;
    const prose = line.replace(/`[^`]*`/g, "");
    for (const match of prose.matchAll(/<Api(?:Link|Signature)\b([^>]*)>/g)) {
      const props = Object.fromEntries(
        Array.from(match[1].matchAll(/\s(to|package|symbol)\s*=\s*(["'])([^"']+)\2/g), (m) => [m[1], m[3]]),
      );
      const target =
        props.to ?? (props.package && props.symbol ? props.package + ":" + props.symbol : undefined);
      if (!target) continue;
      const colon = target.indexOf(":");
      if (colon < 1 || colon === target.length - 1)
        throw Error(file + ":" + (i + 1) + " invalid reference " + target);
      entries.push({
        file,
        line: i + 1,
        alias: target.slice(0, colon),
        path: target.slice(colon + 1).split("."),
      });
    }
  }
  return entries;
}

async function inspect(reader, mapping, ref) {
  if (!Object.hasOwn(mapping, ref.alias)) return "unmapped";
  const value = mapping[ref.alias];
  const spec = typeof value === "string" ? value : value.package;
  const query = reader
    .package(spec, value.entry)
    .exports.where({ path: ref.path })
    .select({ symbolId: true });
  const rows = await reader.all(query);
  return !rows.length ? "missing" : rows.length === 1 ? "found" : "ambiguous";
}

export async function checkReferences(db, refs, candidate, baseline) {
  const issues = [];
  for (const ref of refs) {
    const status = await inspect(db, candidate, ref);
    if (status !== "found") {
      const previous = baseline ? await inspect(db, baseline, ref) : undefined;
      issues.push({ ...ref, status, previous });
    }
  }
  return issues;
}
