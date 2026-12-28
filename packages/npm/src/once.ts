/** Share startup and its result. A failed attempt leaves the next call free to retry. */
export function once<T>(load: () => Promise<T>) {
  let current: Promise<T> | undefined;
  return () => {
    current ??= Promise.resolve().then(load).catch(error => {
      current = undefined;
      throw error;
    });
    return current;
  };
}
