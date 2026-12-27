type Load<T> =
  | { status: "idle" }
  | { status: "loading" | "ready"; promise: Promise<T> };

/** Share startup and the successful result. A failure allows the next call to retry. */
export function once<T>(load: () => Promise<T>) {
  let state: Load<T> = { status: "idle" };
  return () => {
    if (state.status !== "idle") return state.promise;
    const promise = Promise.resolve().then(load);
    state = { status: "loading", promise };
    promise.then(
      () => { state = { status: "ready", promise }; },
      () => { state = { status: "idle" }; },
    );
    return promise;
  };
}
