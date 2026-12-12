import { createCloudflareWorker } from "../../../packages/server/src/cloudflare.mjs";

const grain = createCloudflareWorker({ basePath: "/grain", prefix: "grain" });
const metrics = Object.create(null);

async function upstreamResponse(path, bucket) {
  const object = await bucket.get(path.slice(1));
  if (!object) return new Response(null, { status: 404 });
  return new Response(object.body, {
    headers: { "Content-Type": "application/json", "Content-Length": String(object.size) },
  });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/metrics") {
      const snapshot = structuredClone(metrics);
      if (request.method === "POST") {
        for (const key of Object.keys(metrics)) delete metrics[key];
      }
      return Response.json(snapshot);
    }

    const arm = request.headers.get("x-benchmark-arm") ?? "other";
    const row = metrics[arm] ??= { requests: 0, bytes: 0, paths: {} };
    row.requests++;
    row.paths[pathname] = (row.paths[pathname] ?? 0) + 1;

    let response;
    if (pathname.startsWith("/grain/")) response = await grain.fetch(request, env);
    else if (pathname.startsWith("/upstream/")) response = await upstreamResponse(pathname, env.GRAIN_DOCS);
    else response = new Response(null, { status: 404 });

    row.bytes += Number(response.headers.get("Content-Length") ?? 0);
    return response;
  },
};
