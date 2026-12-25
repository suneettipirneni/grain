import { packageQuery } from "./store/selection.mjs";

// Only exact plans registered by the host can run. Never execute a client-supplied plan.
export function serveQueries(reader, operations) {
  const allowed = new Map(Object.entries(operations));
  return async (request) => {
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
    const name = new URL(request.url).searchParams.get("query");
    if (!allowed.has(name)) return new Response(null, { status: 404 });
    return Response.json(await reader.all(allowed.get(name)), {
      headers: { "Cache-Control": "private, no-store" },
    });
  };
}

export function remote(url, operations, fetcher = globalThis.fetch) {
  const names = new Map(Object.entries(operations).map(([name, query]) => [JSON.stringify(query), name]));
  return {
    package: packageQuery,
    async all(query) {
      const name = names.get(JSON.stringify(query));
      if (name === undefined) throw Error("Unregistered query");
      const endpoint = new URL(url, globalThis.location?.href);
      endpoint.searchParams.set("query", name);
      const response = await fetcher(endpoint);
      if (!response.ok) throw Error("Remote query failed (" + response.status + ")");
      const rows = await response.json();
      if (!Array.isArray(rows)) throw TypeError("Invalid remote rows");
      return rows;
    },
  };
}
