import type { Plan, Statement } from "@graindoc/aql";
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
function query(data: Job) {
  if ("store" in data) return execute(storedReader(data.store), data.request);
  const key = JSON.stringify(data.packages);
  const db = databases.get(key) ?? createNpmDatabase(data.packages);
  databases.delete(key);
  databases.set(key, db);
  if (databases.size > 4) databases.delete(databases.keys().next().value!);

  const statement = (plan: Plan) => ({ plan }) as Statement<unknown>;
  if (data.method === "batch") return db.batch(data.plans.map(statement));
  return db[data.method](statement(data.plans[0]));
}

self.onmessage = async ({ data }: MessageEvent<Job>) => {
  const { key } = data;
  let reply: Reply;
  try {
    const value = await query(data);
    reply = { key, value, reset: compilerStatus === "trapped" };
  } catch (e) {
    const error = e instanceof Error ? e.message : "Could not query npm.";
    reply = { key, error, reset: compilerStatus === "trapped" };
  }
  self.postMessage(reply);
};
