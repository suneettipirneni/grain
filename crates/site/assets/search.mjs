const dialog = document.querySelector('.search-dialog');
const input = dialog.querySelector('input');
const status = dialog.querySelector('[role=status]');
const results = dialog.querySelector('.search-results');
let worker;
let sequence = 0;
let opener;
function query() {
  const text = input.value.trim();
  const id = ++sequence;
  results.replaceChildren();
  if (!text) { status.textContent = 'Type to search.'; return; }
  status.textContent = 'Searching…';
  if (!worker) {
    worker = new Worker(new URL('./search-worker.mjs', import.meta.url), { type: 'module' });
    worker.addEventListener('message', ({ data }) => {
      if (data.id !== sequence) return;
      results.replaceChildren();
      if (data.error) { status.textContent = 'Search could not load. Change your query to try again.'; worker.terminate(); worker = undefined; return; }
      status.textContent = data.results.length ? `${data.results.length} ${data.results.length === 1 ? 'result' : 'results'}` : 'No matching pages. Try a different word.';
      for (const result of data.results) {
        const item = document.createElement('li');
        const link = document.createElement('a'); link.href = result.url;
        const title = document.createElement('strong'); title.textContent = result.title;
        const snippet = document.createElement('p'); snippet.textContent = result.description || result.text.slice(0, 170).trim();
        link.append(title);
        if (result.package) { const context = document.createElement("span"); context.className = "search-context"; context.textContent = `${result.package} · ${result.kind}`; link.append(context); }
        link.append(snippet); item.append(link); results.append(item);
      }
    });
    worker.addEventListener('error', () => { status.textContent = 'Search could not load. Change your query to try again.'; worker?.terminate(); worker = undefined; });
  }
  worker.postMessage({ id, query: text });
}
input.addEventListener('input', query);
dialog.querySelector('.search-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', event => { if (event.target === dialog) { const r = dialog.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close(); } });
dialog.addEventListener('close', () => opener?.focus());
dialog.addEventListener('keydown', event => {
  if (event.key === 'Escape') { event.preventDefault(); dialog.close(); return; }
  const links = [...results.querySelectorAll('a')];
  const current = links.indexOf(document.activeElement);
  if (event.key === 'ArrowDown' && links.length) { event.preventDefault(); links[Math.min(current + 1, links.length - 1)].focus(); }
  if (event.key === 'ArrowUp' && current >= 0) { event.preventDefault(); (current === 0 ? input : links[current - 1]).focus(); }
  if (event.key === 'Enter' && document.activeElement === input && links.length) { event.preventDefault(); links[0].click(); }
});
export function openSearch(trigger) { opener = trigger; if (!dialog.open) dialog.showModal(); input.focus(); }
