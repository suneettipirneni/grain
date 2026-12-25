import type { EntryPoint, PackageId } from "@graindoc/model";
import type { Job, Reply, NpmResult } from "./protocol.js";
export type { NpmResult } from "./protocol.js";
export { npmAddress, exactVersion, validEntry, npmDependencies } from "./address.js";
export { resolveNpmRelease } from "./registry.js";

// Let the host bundler resolve the module worker URL. Creating a client is SSR-safe.
export function createNpmClient(start: () => Worker) {
  let worker: Worker | undefined;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let serial = 0;
  let reset = false;
  const jobs = new Map<
    string,
    {
      resolve: (data: NpmResult) => void;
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
      if (data.value) job.resolve(data.value);
      else job.reject(Error(data.error));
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

  function generate(id: PackageId, point?: EntryPoint) {
    return new Promise<NpmResult>((resolve, reject) => {
      const instance = connect();
      const key = String(++serial);
      instance.postMessage({ key, id, point } satisfies Job);
      clearTimeout(idle);
      jobs.set(key, { resolve, reject, timer: setTimeout(stop, 60000) });
    });
  }
  return { generate, stop };
}
