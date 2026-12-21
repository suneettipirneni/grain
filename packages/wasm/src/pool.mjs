// Each module worker owns a WASI instance. Keep the automatic memory budget
// modest on high-core machines, and never start workers without work.
export function workerCount(size, threads = "auto", cores = globalThis.navigator?.hardwareConcurrency) {
  if (threads !== "auto" && (!Number.isSafeInteger(threads) || threads < 1)) {
    throw new RangeError('threads must be "auto" or a positive integer');
  }
  const available = Number.isSafeInteger(cores) && cores > 0 ? cores : 1;
  return Math.min(size, threads === "auto" ? Math.min(4, available) : threads);
}

export async function generateMany(inputs, { threads = "auto" } = {}) {
  const count = workerCount(inputs.length, threads);
  const results = new Array(inputs.length);
  const workers = [];
  let next = 0;
  try {
    for (let i = 0; i < count; i++) {
      workers.push(new Worker(new URL("./generate-worker.mjs", import.meta.url), { type: "module" }));
    }
    await Promise.all(workers.map(async worker => {
      while (next < inputs.length) {
        const index = next++;
        results[index] = await new Promise((resolve, reject) => {
          worker.onerror = event => reject(new Error(event.message || "Worker failed"));
          worker.onmessageerror = () => reject(new Error("Cannot read worker response"));
          worker.onmessage = ({ data }) => {
            if (data.error) reject(new Error(data.error));
            else resolve(data.result);
          };
          worker.postMessage(inputs[index]);
        });
      }
    }));
    return results;
  } finally {
    for (const worker of workers) worker.terminate();
  }
}
