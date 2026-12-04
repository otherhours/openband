// Preserve shared reader URLs from before the public site moved to the root.
const query = new URLSearchParams(location.search);
if (['demo', 'page', 'article', 'story', 'date', 'view'].some(key => query.has(key))) {
  location.replace('/app' + location.search + location.hash);
}

try {
  if (localStorage.getItem('openband.returning')) {
    const actions = document.querySelector('.intro-actions');
    const sample = actions.querySelector('[href="/app?demo=1"]');
    const reader = actions.querySelector('[href="/app"]');
    reader.textContent = 'Open today’s edition';
    reader.classList.add('primary');
    sample.classList.remove('primary');
    actions.prepend(reader);
  }
} catch { /* First-visit actions remain available. */ }
