import { extractNpm, exhausted } from "./compiler.js";
import type { Job, Reply } from "./protocol.js";

self.onmessage = async ({ data }: MessageEvent<Job>) => {
  const reply: Reply = { key: data.key };
  try {
    reply.value = await extractNpm(data.id, data.point);
  } catch (e) {
    reply.error = e instanceof Error ? e.message : "Could not generate declarations.";
  }
  reply.reset = exhausted;
  self.postMessage(reply);
};
