import { extract } from "@graindoc/npm";
import { typeView } from "@graindoc/wasm";

// Only an explicit extraction can reach the npm registry. Type views reuse stored rows.
self.onmessage = async ({ data }) => {
  try {
    if (data.view) {
      const { model, id, mode, depth } = data.view;
      self.postMessage({ result: await typeView(model, id, { mode, depth }) });
      return;
    }
    const model = await extract(data.source, data.entry);
    self.postMessage({ result: model });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
