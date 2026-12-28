import { after } from "next/server";
import { preview } from "../../../lib/preview.ts";
import { openRelease, RegistryError } from "../../../lib/registry.ts";
import { previewRequest } from "../../../lib/declarations.ts";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const target = previewRequest(params.get("href"));
  const offset = Number(params.get("offset"));
  if (!target || !Number.isSafeInteger(offset) || offset < 0)
    return Response.json({ error: "Invalid declaration" }, { status: 400 });
  const { id, selected } = target;
  try {
    const release = await openRelease(id, selected.entryPoint, undefined, after);
    const result = await preview(release, selected, offset);
    if (!result) return Response.json({ error: "No declaration found" }, { status: 404 });
    return Response.json(result, {
      headers: { "Cache-Control": "public, max-age=86400, s-maxage=2592000, stale-while-revalidate=604800" },
    });
  } catch (error) {
    if (!(error instanceof RegistryError)) throw error;
    return Response.json({ error: "Preview unavailable" }, { status: 404 });
  }
}
