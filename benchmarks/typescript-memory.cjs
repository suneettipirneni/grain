// Diagnostic preload for the unmodified bridge. Never used by production CLI.
const fs = require("node:fs");
const path = require("node:path");
const v8 = require("node:v8");
const directory = path.resolve(process.env.GRAIN_MEMORY_DIR);
const compiler = path.dirname(path.resolve(process.argv[1]));
const profile = require(path.join(compiler, "profile.cjs"));
const native = require(path.join(compiler, "native.cjs"));
fs.mkdirSync(directory, { recursive: true });
const emit = (stage, values) => process.stderr.write(`GRAIN_PROFILE ${JSON.stringify({ stage, ...values })}\n`);
const forceGC = process.env.GRAIN_MEMORY_GC === "1";
if (forceGC && !global.gc) throw new Error("Diagnostic GC requires node --expose-gc");
let inspector;
const phase = profile.phase;
profile.phase = stage => {
  if (stage === "ts.traversal" && process.env.GRAIN_MEMORY_ALLOCATIONS === "1") {
    inspector = new (require("node:inspector").Session)();
    inspector.connect();
    inspector.post("HeapProfiler.startSampling", {
      samplingInterval: 32768, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true,
    }, error => { if (error) throw error; });
  }
  const end = phase(stage);
  return () => {
    end();
    if (stage === "ts.traversal" && inspector) {
      inspector.post("HeapProfiler.stopSampling", (error, result) => {
        if (error) throw error;
        fs.writeFileSync(path.join(directory, "node.heapprofile"), JSON.stringify(result.profile));
      });
      inspector.disconnect();
    }
    const memory = suffix => emit(`memory.${stage}.${suffix}`, {
      ...process.memoryUsage(), spaces: v8.getHeapSpaceStatistics(),
    });
    memory("natural");
    if (forceGC) { global.gc(); memory("after_gc"); }
  };
};
const open = native.openNativeCompiler;
native.openNativeCompiler = options => {
  const ts = open(options);
  const report = ts.native.profile;
  ts.native.profile = stage => {
    report?.(stage);
    if (process.env.GRAIN_MEMORY_GO_HEAP === "1") {
      const destination = path.join(directory, stage);
      fs.mkdirSync(destination, { recursive: true });
      emit(`memory.go.${stage}`, { file: ts.native.api.debug.saveHeapProfile(destination) });
    }
  };
  return ts;
};
