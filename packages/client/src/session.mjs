import { validateQuery } from "./store/selection.mjs";

// One per request or mounted snapshot. Keep a stable promise for Suspense retries.
export function createSession(reader, initial = []) {
  const ready = new Map(initial);
  const pending = new Map();
  const errors = new Map();

  function load(query) {
    const plan = validateQuery(query);
    const key = JSON.stringify(plan);
    if (!ready.has(key) && !pending.has(key)) {
      const promise = Promise.resolve().then(() => reader.all(plan));
      pending.set(key, promise);
      promise.then(
        (rows) => {
          if (pending.get(key) === promise) ready.set(key, rows);
        },
        (error) => {
          if (pending.get(key) === promise) errors.set(key, error);
        },
      );
    }
    return key;
  }
  return {
    preload(query) {
      const key = load(query);
      return pending.get(key) ?? Promise.resolve(ready.get(key));
    },
    read(query) {
      const key = load(query);
      if (errors.has(key)) throw errors.get(key);
      if (ready.has(key)) return ready.get(key);
      throw pending.get(key);
    },
    dehydrate() {
      return [...ready];
    },
    clear() {
      pending.clear();
      ready.clear();
      errors.clear();
    },
  };
}
