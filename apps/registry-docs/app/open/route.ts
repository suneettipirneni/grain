import { registryOf, address, packageHref } from "../../lib/address.ts";
import { specifier } from "../../lib/search.ts";

export function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const name = params.get("package")?.trim() ?? "";
  const version = params.get("version")?.trim();
  const registry = registryOf(params.get("registry") ?? "npm");
  const id = registry && (version ? address(name, version, registry) : specifier(name, registry));
  return new Response(null, {
    status: 303,
    headers: { location: id ? packageHref(id) : "/?invalid=1&registry=" + (registry ?? "npm") },
  });
}
