const worker = new Worker(new URL("./worker.mjs", import.meta.url), { type: "module" });
const button = document.querySelector("button");
const source = document.querySelector("textarea");
const status = document.querySelector("[role=status]");
const preview = document.querySelector("pre");
const link = document.querySelector("a");

document.querySelector("input").onchange = async (event) => {
  const file = event.target.files[0];
  if (file) source.value = await file.text();
};

button.onclick = () => {
  button.disabled = true;
  preview.hidden = link.hidden = true;
  if (link.href) URL.revokeObjectURL(link.href);
  status.textContent = "Generating…";
  worker.postMessage({
    name: "@example/catalog",
    version: "1.0.0",
    files: { "index.d.ts": source.value },
  });
};

worker.onerror = () => {
  status.textContent = "Worker stopped. Reload to retry.";
};

worker.onmessage = ({ data }) => {
  button.disabled = false;
  if (data.error) {
    status.textContent = data.error;
    return;
  }
  const { model, markdown } = data;
  const pkg = model.packages[0];
  status.textContent = ["Generated", ...(pkg.diagnostics ?? []).map(d => d.message)].join(" · ");
  preview.textContent = Object.values(markdown).join("\n");
  link.href = URL.createObjectURL(new Blob([JSON.stringify(model)], { type: "application/json" }));
  preview.hidden = link.hidden = false;
};
