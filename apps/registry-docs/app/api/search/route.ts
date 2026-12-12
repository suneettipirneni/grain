import { registryOf } from "../../../lib/address.ts";
import { searchPackages } from "../../../lib/registry-search.ts";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const registry = registryOf(params.get("registry") ?? "npm");
  const text = params.get("q")?.trim();
  const from = Number(params.get("from") ?? 0);
  if (!registry || !text || text.length > 214 || !Number.isSafeInteger(from) || from < 0 || from > 100000) {
    return Response.json({ error: "Invalid search" }, { status: 400 });
  }
  try {
    return Response.json(await searchPackages(registry, text, from), {
      headers: { "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600" },
    });
  } catch {
    return Response.json({ error: "Package search is temporarily unavailable." }, { status: 503 });
  }
}
