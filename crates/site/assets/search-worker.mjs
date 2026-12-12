import MiniSearch from './minisearch.mjs';
let loading;
async function load() {
  const response = await fetch(new URL('./search.json', import.meta.url));
  if (!response.ok) throw new Error('Search data unavailable');
  const docs = await response.json();
  const search = new MiniSearch({ fields: ['title', 'headings', 'text'], storeFields: ['title', 'url', 'description', 'text', 'kind', 'package'], searchOptions: { boost: { title: 5, headings: 2 }, prefix: true, fuzzy: 0.15 } });
  search.addAll(docs);
  return search;
}
self.addEventListener('message', async ({ data }) => {
  try { loading ??= load(); const search = await loading; self.postMessage({ id: data.id, results: search.search(data.query).slice(0, 12) }); }
  catch { loading = undefined; self.postMessage({ id: data.id, error: true }); }
});
