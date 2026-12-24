import { DurableObject, exports as worker } from "cloudflare:workers";
import { PackageDatabase as SQLite, connectDatabase } from "@graindoc/server/sqlite";
import wasm from "@graindoc/server/worker.wasm";
import { compiler } from "../dist/compiler.js";

export { compiler };

/** Re-export from the Worker entry point under this name. */
export class PackageDatabase extends DurableObject {
  #database = new SQLite(this.ctx.storage, {
    compiler,
    wasm,
    assets: import.meta.env?.DEV ? undefined : this.env.ASSETS,
  });

  query(request) {
    if ("plan" in request) return this.#database.query(request);
    // Serialize first imports so concurrent page loaders share one extraction.
    return this.ctx.blockConcurrencyWhile(() => this.#database.query(request));
  }
}

/** The first query for a package opens its SQLite-backed Durable Object. */
export function openDatabase(site) {
  return connectDatabase(site, (name) => worker.PackageDatabase.getByName(name));
}
