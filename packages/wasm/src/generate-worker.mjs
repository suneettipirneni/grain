import { generate } from "./generate.mjs";

self.onmessage = async ({ data }) => {
  try {
    self.postMessage({ result: await generate(data) });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
