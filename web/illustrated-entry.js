// Only the legacy owner view checks a session. Public browsing has no account requests.
const query = new URLSearchParams(location.search);
const owner = query.get('owner') === '1';
async function openReader() {
  const view = document.getElementById('view');
  view.textContent = 'Opening your edition…';
  try {
    if (!owner) {
      const [{ createLocalReader }, { personalize }] = await Promise.all([
        import('./local-reader.js'), import('./personalization.js'),
      ]);
      const sample = query.get('sample') === '1';
      const local = await createLocalReader({ sample });
      if (sample) {
        const banner = document.createElement('aside');
        banner.className = 'sample-banner';
        const exit = document.createElement('a');
        exit.href = '/';
        exit.textContent = 'Exit sample';
        banner.append('Sample edition · Changes reset on reload. ', exit);
        document.querySelector('.topbar').after(banner);
      }
      window.OpenbandLocal = Object.assign(local, personalize(local));
      document.documentElement.setAttribute('data-public', '');
      await import('/illustrated/app.js');
      return;
    }
    const response = await fetch('/api/auth/session', { cache: 'no-store', mode: 'same-origin', redirect: 'error' });
    if (!response.ok) throw new Error('Session unavailable');
    const session = await response.json();
    if (session.enabled !== true || typeof session.authenticated !== 'boolean') throw new Error('Invalid session');
    if (!session.authenticated) {
      location.replace('/app?signin=1' + location.hash);
      return;
    }
    await import('/illustrated/app.js');
  } catch {
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'btn';
    retry.textContent = 'Try again';
    retry.addEventListener('click', () => location.reload());
    const message = document.createElement('p');
    message.textContent = 'Your edition could not be opened.';
    view.replaceChildren(message, retry);
  }
}

window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload();
});
if (owner && typeof BroadcastChannel !== 'undefined') {
  const changes = new BroadcastChannel('openband.reader-changes');
  window.addEventListener('openband:signed-out', () => changes.postMessage('auth/sign-out'));
  changes.onmessage = event => {
    if (typeof event.data === 'string' && event.data.startsWith('auth/')) location.reload();
  };
}

// Keep bookmarked library and historical edition links on their original /app routes.
const classic = ['signin', 'demo', 'page', 'article', 'story', 'date', 'view'].some(key => query.has(key));
if (location.pathname === '/' && (owner || classic)) {
  location.replace('/app' + location.search + location.hash);
} else if (location.pathname === '/' && ['#guide'].includes(location.hash)) {
  location.replace('/about#guide');
} else {
  openReader();
}
