import { generate } from "@graindoc/wasm";

self.onmessage = async ({ data }) => {
  try {
    self.postMessage(await generate(data));
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
