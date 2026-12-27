import { validateQuery } from "./store/selection.mjs";

// One state per plan, scoped to a request or mounted snapshot. Replacing or
// clearing a pending entry detaches its completion from the new generation.
export function createSession(reader, initial = []) {
  const entries = new Map(initial.map(([key, rows]) => [key, { status: "ready", rows, promise: Promise.resolve(rows) }]));

  function load(query, retry = false) {
    const plan = validateQuery(query);
    const key = JSON.stringify(plan);
    const existing = entries.get(key);
    if (existing && !(retry && existing.status === "failed")) return existing;

    const promise = Promise.resolve().then(() => reader.all(plan));
    const pending = { status: "pending", promise };
    entries.set(key, pending);
    function settle(result) {
      if (entries.get(key) === pending) entries.set(key, { ...result, promise });
    }
    promise.then(
      rows => settle({ status: "ready", rows }),
      error => settle({ status: "failed", error }),
    );
    return pending;
  }

  return {
    preload: query => load(query).promise,
    retry: query => load(query, true).promise,
    read(query) {
      const entry = load(query);
      switch (entry.status) {
        case "ready": return entry.rows;
        case "failed": throw entry.error;
        case "pending": throw entry.promise;
      }
    },
    dehydrate() {
      const result = [];
      for (const [key, entry] of entries) if (entry.status === "ready") result.push([key, entry.rows]);
      return result;
    },
    clear() {
      entries.clear();
    },
  };
}
