// Keep the compiler out of the initial bundle. The module loader shares a
// single instance across calls in this worker, with a fresh VFS per request.
export async function generate(input) {
  const source = JSON.stringify(input);
  const { default: binding } = await import("#binding");
  return JSON.parse(binding.generate(source));
}

export async function extract(input) {
  const source = JSON.stringify(input);
  const { default: binding } = await import("#binding");
  return JSON.parse(binding.extract(source));
}
