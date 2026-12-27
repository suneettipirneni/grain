import { parseApiModel } from "@graindoc/model";

const encoder = new TextEncoder();
const hash = token => crypto.subtle.digest("SHA-256", encoder.encode(token));

async function authorized(request, token) {
  const header = request.headers.get("Authorization");
  if (!header?.startsWith("Bearer ")) return false;
  const [actual, expected] = await Promise.all([hash(header.slice(7)), hash(token)]);
  const a = new Uint8Array(actual);
  const b = new Uint8Array(expected);
  return a.reduce((difference, value, i) => difference | (value ^ b[i]), 0) === 0;
}

function reply(status, value) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

export function createGrainPublishHandler({ store, token }) {
  if (!token) throw new TypeError("Grain publishing requires a bearer token");
  return async request => {
    if (request.method !== "POST") return reply(405, { error: "Expected POST" });
    if (!await authorized(request, token)) return reply(401, { error: "Unauthorized" });
    const base = request.headers.get("If-Match");
    if (base === null ? request.headers.get("If-None-Match") !== "*" : !/^"[^"]+"$/.test(base)) {
      return reply(428, { error: "Expected a model version" });
    }
    let text;
    try {
      text = await request.text();
      parseApiModel(text);
    } catch {
      return reply(400, { error: "Invalid API model" });
    }
    try {
      const etag = await store.commitModel(text, base);
      return etag ? reply(200, { etag, changed: 1 }) : reply(409, { error: "Stale model version" });
    } catch {
      return reply(500, { error: "Could not store model" });
    }
  };
}
