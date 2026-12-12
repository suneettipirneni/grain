import { after } from "next/server";
import { previewDocs } from "../../../lib/preview-docs.ts";
import { previewMembers } from "../../../lib/preview-members.ts";
import { packageLinks } from "../../../lib/links.ts";
import type { PreviewData } from "../../../lib/types.ts";
import { openRelease, RegistryError } from "../../../lib/registry.ts";
import { highlightedParts } from "../../../lib/highlighting.ts";
import { previewRequest, resolveDeclaration } from "../../../lib/declarations.ts";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const target = previewRequest(params.get("href"));
  const offset = Number(params.get("offset"));
  if (!target || !Number.isSafeInteger(offset) || offset < 0)
    return Response.json({ error: "Invalid declaration" }, { status: 400 });
  const { id, selected } = target;
  try {
    const release = await openRelease(id, selected.entryPoint, undefined, after);
    const { view } = release;
    const { summary, matches, entryPoint } = resolveDeclaration(view, selected);
    const selectedSymbol = summary ?? matches[0]?.symbol;
    const symbol = selectedSymbol && (await view.symbol(selectedSymbol.id));
    if (!symbol) return Response.json({ error: "No declaration found" }, { status: 404 });
    const source = symbol.signature.text;
    const excerpt = source.length > 900 ? source.slice(0, 896) + " …" : source;
    const { hrefFor } = packageLinks(release, entryPoint);
    const [[part], page] = await Promise.all([
      highlightedParts(excerpt, view.meta.language),
      previewMembers(view, symbol, entryPoint, hrefFor, offset),
    ]);
    return Response.json(
      {
        name: symbol.name,
        kind: symbol.kind,
        pkg: id.name,
        version: id.version,
        tokens: part.tokens,
        summary: previewDocs(symbol.documentation, hrefFor),
        ...page,
      } satisfies PreviewData,
      { headers: { "Cache-Control": "public, max-age=86400, s-maxage=2592000, stale-while-revalidate=604800" } },
    );
  } catch (error) {
    if (!(error instanceof RegistryError)) throw error;
    return Response.json({ error: "Preview unavailable" }, { status: 404 });
  }
}
