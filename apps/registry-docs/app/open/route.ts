import { releaseFor, RegistryError } from "../../lib/registry.ts";
import { registryOf, address, packageHref, selection } from "../../lib/address.ts";
import { specifier } from "../../lib/search.ts";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const name = params.get("package")?.trim() ?? "";
  const version = params.get("version")?.trim();
  const registry = registryOf(params.get("registry") ?? "npm");
  const id = registry && (version ? address(name, version, registry) : specifier(name, registry));
  if (id) {
    try {
      const release = await releaseFor(id);
      const selected = selection({
        ...Object.fromEntries(params),
        symbol: params.getAll("symbol"),
        condition: params.getAll("condition"),
      });
      return new Response(null, { status: 303, headers: { location: packageHref(release, selected) } });
    } catch (error) {
      if (!(error instanceof RegistryError)) throw error;
    }
  }
  const query = new URLSearchParams({ invalid: "1", registry: registry ?? "npm", q: name ?? "" });
  return new Response(null, { status: 303, headers: { location: `/?${query}` } });
}
