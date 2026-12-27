import type { Statement } from "@graindoc/aql";
import type { Database } from "@graindoc/crawler/aql";
import { compilerStatus } from "./compiler.js";
import { createNpmDatabase } from "./database.js";
import { storedReader } from "./reader.js";
import type { Store, StoreRequest, Job, Reply } from "./protocol.js";

// Keep repeated declaration lookups in the worker. Only AQL results cross the boundary.
function execute(store: Store, request: StoreRequest) {
  switch (request.method) {
    case "getArticle": return store.getArticle(...request.args);
    case "getDeclaration": return store.getDeclaration(...request.args);
    case "getPreviews": return store.getPreviews(...request.args);
    case "typeView": return store.typeView(...request.args);
    case "importRelease": return store.importRelease(...request.args);
    case "retryImport": return store.retryImport(...request.args);
    case "navigation": return store.navigation(...request.args);
  }
}

const databases = new Map<string, Database>();
self.onmessage = async ({ data }: MessageEvent<Job>) => {
  const reply: Reply = { key: data.key };
  try {
    if ("store" in data) {
      reply.value = await execute(storedReader(data.store), data.request);
    } else {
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
    }
  } catch (e) {
    reply.error = e instanceof Error ? e.message : "Could not query npm.";
  }
  reply.reset = compilerStatus === "trapped";
  self.postMessage(reply);
};
