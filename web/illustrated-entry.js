// Personal editions are published behind the existing Openband session.
async function openReader() {
  const view = document.getElementById('view');
  view.textContent = 'Opening your edition…';
  try {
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
if (typeof BroadcastChannel !== 'undefined') {
  const changes = new BroadcastChannel('openband.reader-changes');
  window.addEventListener('openband:signed-out', () => changes.postMessage('auth/sign-out'));
  changes.onmessage = event => {
    if (typeof event.data === 'string' && event.data.startsWith('auth/')) location.reload();
  };
}
openReader();
