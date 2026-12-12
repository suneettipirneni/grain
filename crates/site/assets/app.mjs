const trigger = document.querySelector('.search-trigger');
if (trigger) {
  trigger.hidden = false;
  let search;
  const open = async () => {
    try { search ??= import('./search.mjs'); (await search).openSearch(trigger); }
    catch { search = undefined; trigger.querySelector('span').textContent = 'Search unavailable. Try again.'; }
  };
  trigger.addEventListener('click', open);
  document.addEventListener('keydown', event => {
    if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.target.closest('input,textarea,select,[contenteditable]')) { event.preventDefault(); open(); }
  });
}
const navigation = document.querySelector('.navigation');
const compact = matchMedia('(max-width: 1000px)');
if (navigation) {
  navigation.open = !compact.matches;
  compact.addEventListener('change', () => { navigation.open = !compact.matches; });
}
for (const button of document.querySelectorAll('.copy-code')) {
  button.hidden = false;
  button.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(button.closest('.code-block').querySelector('pre').textContent); button.textContent = 'Copied'; }
    catch { button.textContent = 'Select code to copy'; }
    setTimeout(() => { button.textContent = 'Copy code'; }, 2000);
  });
}
if (document.body.dataset.preview) {
  let revision;
  const statusUrl = '/_grain/status';
  const poll = async () => {
    try {
      const response = await fetch(statusUrl, { cache: 'no-store' });
      if (!response.ok) return;
      const state = await response.json();
      if (state.base && state.base !== document.body.dataset.base) { location.assign(state.base + location.pathname.slice(document.body.dataset.base.length)); return; }
      let notice = document.querySelector('.preview-error');
      if (state.error) {
        if (!notice) { notice = document.createElement('div'); notice.className = 'preview-error'; notice.setAttribute('role', 'alert'); document.body.append(notice); }
        notice.textContent = `Build failed. Showing the last successful preview.\n${state.error}`;
      } else { notice?.remove(); }
      if (revision !== undefined && state.revision !== revision) location.reload();
      revision = state.revision;
    } catch { /* Keep the readable preview while the local server restarts. */ }
    finally { setTimeout(poll, 500); }
  };
  poll();
}
