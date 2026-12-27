export function readState(state) {
  if (state === undefined) return new Map();
  const artifacts = state?.artifacts;
  if (state?.version !== 1 || !artifacts || typeof artifacts !== "object" || Array.isArray(artifacts)) {
    throw new TypeError("Invalid Grain client state");
  }
  const entries = Object.entries(artifacts);
  if (entries.some(([path]) => path !== "model.json")) {
    throw new TypeError("Invalid Grain artifact path in client state");
  }
  return new Map(entries);
}
