import type { ArticleInput } from "@graindoc/client/helpers";
import { createNpmStore, type NpmSource, type StoredNpmRelease } from "./store.js";

/** Only explicit imports may use the network. All other methods read the
 * exact revision opened by the loader, including after a worker restart. */
export function storedReader(options: Parameters<typeof createNpmStore>[0]) {
  const store = createNpmStore(options);
  async function index(stored: StoredNpmRelease) {
    const data = await store.read(stored, reader => reader.getPackageIndex(), { allEntries: true });
    if (!data) throw Error("Package is not stored");
    return { ...data, stored };
  }
  return {
    async importRelease(source: NpmSource) {
      return index(await store.import(source));
    },
    retryImport: (source: NpmSource) => store.import(source, { retry: true }),
    async navigation(source: NpmSource) {
      const stored = await store.find(source);
      return stored && index(stored);
    },
    getArticle: (stored: StoredNpmRelease, input: ArticleInput) =>
      store.read(stored, reader => reader.getArticle(input)),
    getDeclaration: (stored: StoredNpmRelease, id: string) =>
      store.read(stored, reader => reader.getDeclaration(id)),
    getPreviews: (stored: StoredNpmRelease, ids: readonly string[]) =>
      store.read(stored, reader => reader.getPreviews(ids)),
    typeView: store.typeView,
  };
}
