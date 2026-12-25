// RPC boundaries are private to the playground. Queries and extraction use distinct workers.
let requestNumber = 0;
function send(payload) {
  if (!worker) setup();
  return new Promise((resolve, reject) => {
    const id = "local-" + ++requestNumber;
    requests.set(id, { resolve, reject });
    worker.postMessage({ id, ...payload });
  });
}
async function sqlite(filename) {
  if (!worker) setup(filename);
  await send({ op: "status" });
  return { save: (model) => send({ op: "add", model }) };
}
function unpack(encoded) {
  const data = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip")));
}
let compiler;
let compilerTail = Promise.resolve();
async function compile(data) {
  if (!compiler) {
    const script = await unpack(importer).blob();
    const url = URL.createObjectURL(new Blob([script], { type: "text/javascript" }));
    compiler = new Worker(url);
    URL.revokeObjectURL(url);
  }
  return new Promise((resolve, reject) => {
    function stopCompiler() {
      clearTimeout(timer);
      compiler.terminate();
      compiler = null;
    }
    function failed(message) {
      stopCompiler();
      reject(Error(message));
    }
    const timer = setTimeout(() => failed("Compiler timed out. Try a smaller entry point."), 90000);
    compiler.onmessage = ({ data }) => {
      clearTimeout(timer);
      if (data.error) return failed(data.error);
      // A fallback may follow a WASI trap. Keep the result for review, but
      // start the next job in a fresh worker without touching SQLite.
      if (data.result.packages?.[0]?.extensions?.["grain.npm"]?.simplified) stopCompiler();
      resolve(data.result);
    };
    compiler.onerror = (event) => failed(event.message || "Could not start the compiler.");
    compiler.postMessage(data);
  });
}
function compute(data) {
  const job = compilerTail.then(() => compile(data));
  compilerTail = job.catch(() => {});
  return job;
}
function extract(source, entry) {
  return compute({ source, entry });
}
