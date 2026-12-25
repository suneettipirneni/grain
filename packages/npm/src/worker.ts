import type { Statement } from "@graindoc/aql";
import type { Database } from "@graindoc/crawler/aql";
import { exhausted } from "./compiler.js";
import { createNpmDatabase } from "./database.js";
import type { Job, Reply } from "./protocol.js";

// Keep repeated declaration lookups in the worker. Only AQL results cross the boundary.
const databases = new Map<string, Database>();
self.onmessage = async ({ data }: MessageEvent<Job>) => {
  const reply: Reply = { key: data.key };
  try {
    const key = JSON.stringify(data.packages);
    const db = databases.get(key) ?? createNpmDatabase(data.packages);
    databases.delete(key);
    databases.set(key, db);
    if (databases.size > 4) databases.delete(databases.keys().next().value!);
    const statements = data.plans.map((plan) => ({ plan }) as Statement<unknown>);
    reply.value =
      data.method === "batch"
        ? await db.batch(statements)
        : data.method === "all"
          ? await db.all(statements[0])
          : await db.get(statements[0]);
  } catch (e) {
    reply.error = e instanceof Error ? e.message : "Could not query npm.";
  }
  reply.reset = exhausted;
  self.postMessage(reply);
};
