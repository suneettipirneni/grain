import type { Statement } from "@graindoc/aql";
import type { Database } from "@graindoc/crawler/aql";
import type { NpmPackage } from "./database.js";
import type { Job, Reply, Request, Store, StoreOptions } from "./protocol.js";

type Lifecycle =
  | { status: "busy" }
  | { status: "idle"; timer: ReturnType<typeof setTimeout> }
  | { status: "draining" }
  | { status: "stopped" };

// A fresh retry leaves outstanding requests on the old worker. Each worker
// owns its timers and replies, so late messages cannot affect its successor.
function launch(worker: Worker, onStop: () => void) {
  let phase: Lifecycle = { status: "busy" };
  let serial = 0;
  // A trapped compiler can still answer reads against its fallback catalog.
  let compiler: { status: "ready" } | { status: "fallback"; catalog: readonly NpmPackage[] } = { status: "ready" };
  const jobs = new Map<string, {
    catalog?: readonly NpmPackage[];
    resolve(value: unknown): void;
    reject(error: Error): void;
    timer: ReturnType<typeof setTimeout>;
  }>();
  function stop(error = Error("The browser compiler stopped. Retry the package to restart it.")) {
    if (phase.status === "stopped") return;
    if (phase.status === "idle") clearTimeout(phase.timer);
    phase = { status: "stopped" };
    worker.terminate();
    onStop();
    for (const job of jobs.values()) {
      clearTimeout(job.timer);
      job.reject(error);
    }
    jobs.clear();
  }
  function drain() {
    if (jobs.size) phase = { status: "draining" };
    else stop();
  }
  worker.onerror = worker.onmessageerror = () => stop();
  worker.onmessage = ({ data }: MessageEvent<Reply>) => {
    const job = jobs.get(data.key);
    if (!job) return;
    clearTimeout(job.timer);
    jobs.delete(data.key);
    if (data.error !== undefined) job.reject(Error(data.error));
    else job.resolve(data.value);
    if (data.reset && job.catalog) compiler = { status: "fallback", catalog: job.catalog };
    if (phase.status === "draining" || (data.reset && !job.catalog)) drain();
    else if (!jobs.size) phase = { status: "idle", timer: setTimeout(() => stop(), 180000) };
  };
  function send<T>(request: Request): Promise<T> {
    if (phase.status === "idle") clearTimeout(phase.timer);
    phase = { status: "busy" };
    const key = String(++serial);
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => stop(Error("The package request timed out.")), 60000);
      jobs.set(key, { timer, catalog: "packages" in request ? request.packages : undefined, resolve: value => resolve(value as T), reject });
      try {
        worker.postMessage({ ...request, key } satisfies Job);
      } catch (error) {
        stop(error instanceof Error ? error : Error("Cannot send request"));
      }
    });
  }
  return { send, drain, stop, accepts: (catalog?: readonly NpmPackage[]) =>
    (phase.status === "idle" || phase.status === "busy") &&
    (compiler.status === "ready" || compiler.catalog === catalog) };
}

/** SSR-safe until the first read. The host bundler supplies the module URL. */
export function createNpmWorker(start: () => Worker) {
  const workers = new Set<ReturnType<typeof launch>>();
  let current: ReturnType<typeof launch> | undefined;
  function send<T>(request: Request): Promise<T> {
    const catalog = "packages" in request ? request.packages : undefined;
    const retry = "store" in request && request.request.method === "retryImport";
    if (retry || !current?.accepts(catalog)) {
      current?.drain();
      const next = launch(start(), () => workers.delete(next));
      workers.add(next);
      current = next;
    }
    return current.send<T>(request);
  }
  function database(packages: readonly NpmPackage[]): Database {
    return {
      all: <Row>(q: Statement<Row>) => send<Row[]>({ packages, method: "all", plans: [q.plan] }),
      get: <Row>(q: Statement<Row>) => send<Row | undefined>({ packages, method: "get", plans: [q.plan] }),
      batch: <Row>(qs: readonly Statement<Row>[]) =>
        send<(Row | undefined)[]>({ packages, method: "batch", plans: qs.map(q => q.plan) }),
    };
  }
  function store(store: StoreOptions): Store {
    return {
      importRelease: (...args) => send({ store, request: { method: "importRelease", args } }),
      retryImport: (...args) => send({ store, request: { method: "retryImport", args } }),
      navigation: (...args) => send({ store, request: { method: "navigation", args } }),
      getArticle: (...args) => send({ store, request: { method: "getArticle", args } }),
      getDeclaration: (...args) => send({ store, request: { method: "getDeclaration", args } }),
      getPreviews: (...args) => send({ store, request: { method: "getPreviews", args } }),
      typeView: (...args) => send({ store, request: { method: "typeView", args } }),
    };
  }
  function stop() {
    for (const worker of workers) worker.stop();
    current = undefined;
  }
  return { database, store, stop };
}
