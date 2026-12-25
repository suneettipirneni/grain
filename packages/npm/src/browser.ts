import type { Statement } from "@graindoc/aql";
import type { Database } from "@graindoc/crawler/aql";
import type { NpmPackage } from "./database.js";
import type { Job, Reply } from "./protocol.js";

// Let the host bundler resolve the module worker URL. Creating a client is SSR-safe.
export function createNpmWorker(start: () => Worker) {
  let worker: Worker | undefined;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let serial = 0;
  let reset = false;
  const jobs = new Map<
    string,
    {
      resolve: (data: unknown) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();

  function stop() {
    clearTimeout(idle);
    worker?.terminate();
    worker = undefined;
    reset = false;
    for (const job of jobs.values()) {
      clearTimeout(job.timer);
      job.reject(Error("The browser compiler stopped. Retry the package to restart it."));
    }
    jobs.clear();
  }

  function connect() {
    if (worker) return worker;
    const instance = start();
    instance.onerror = instance.onmessageerror = () => {
      if (worker === instance) stop();
    };
    instance.onmessage = ({ data }: MessageEvent<Reply>) => {
      const job = jobs.get(data.key);
      if (!job) return;
      clearTimeout(job.timer);
      jobs.delete(data.key);
      if (data.error !== undefined) job.reject(Error(data.error));
      else job.resolve(data.value);
      // A trapped WASI instance must be replaced after outstanding jobs drain.
      reset ||= !!data.reset;
      if (!jobs.size) {
        if (reset) stop();
        else idle = setTimeout(stop, 180000);
      }
    };
    worker = instance;
    return instance;
  }

  function send(
    packages: readonly NpmPackage[],
    method: Job["method"],
    queries: readonly Statement<unknown>[],
  ) {
    return new Promise<unknown>((resolve, reject) => {
      const plans = queries.map((query) => query.plan);
      const instance = connect();
      const key = String(++serial);
      instance.postMessage({ key, packages, method, plans } satisfies Job);
      clearTimeout(idle);
      jobs.set(key, { resolve, reject, timer: setTimeout(stop, 60000) });
    });
  }
  function database(packages: readonly NpmPackage[]): Database {
    return {
      all: <Row>(q: Statement<Row>) => send(packages, "all", [q]) as Promise<Row[]>,
      get: <Row>(q: Statement<Row>) => send(packages, "get", [q]) as Promise<Row | undefined>,
      batch: <Row>(qs: readonly Statement<Row>[]) =>
        send(packages, "batch", qs) as Promise<(Row | undefined)[]>,
    };
  }
  return { database, stop };
}
