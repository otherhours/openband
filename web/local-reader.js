import { publicItem, validatePublic } from './public-edition.js';
import { selectEdition } from './story-picks.js';
import { evaluator, validRules } from './relevance.js';

const ageLimit = 90 * 86400000;
const topics = ['technology', 'science', 'business', 'world', 'politics', 'culture', 'general'];
const only = (value, fields) => value && typeof value === 'object' &&
  Object.keys(value).every(field => fields.includes(field));
const validId = value => typeof value === 'string' && /^[\w-]{1,80}$/.test(value);
const strings = value => Array.isArray(value) && value.every(x => typeof x === 'string' && x.length <= 600);

// Backup files are untrusted. In particular, never import arbitrary article links,
// API keys, account records or HTML from an older edition.
function valid(key, value) {
  if (typeof key !== 'string') return false;
  if (['enabled', 'welcomed'].includes(key)) return typeof value === 'boolean';
  if (['topics', 'muted'].includes(key)) return strings(value) && value.every(t => topics.includes(t));
  if (key === 'rules') return validRules(value);
  if (key === 'publishers') return strings(value);
  if (key === 'creators') return Array.isArray(value) && value.every(c =>
    only(c, ['id', 'name', 'handle', 'enabled']) && typeof c.id === 'string' && /^UC[\w-]{22}$/.test(c.id) && strings([c.name, c.handle ?? '']) && typeof c.enabled === 'boolean');
  if (key.startsWith('save:')) return only(value, ['item', 'saved']) && publicItem(value.item) && key === 'save:' + value.item.id && Number.isFinite(value.saved);
  if (key.startsWith('signal:')) return only(value,
    ['id', 'title', 'publisher', 'topic', 'rating', 'intent', 'worth', 'saved', 'opened', 'compared', 'updated_at']) &&
    validId(value.id) && key === 'signal:' + value.id &&
    strings([value.title, value.publisher, value.topic]) && topics.includes(value.topic) &&
    [-1, 0, 1, undefined].includes(value.rating) &&
    [-1, 1, undefined].includes(value.worth) &&
    [value.intent, value.worth, value.rating].filter(Boolean).length <= 1 &&
    ['matters', 'skip', 'curious', 'updates', undefined].includes(value.intent) && Number.isFinite(Date.parse(value.updated_at)) &&
    Date.parse(value.updated_at) <= Date.now() + 60000 &&
    ['opened', 'compared', 'saved'].every(k => value[k] === undefined || typeof value[k] === 'boolean');
  if (/^openband\.lineup\.position\.v1(\.filtered|\.personal)?$/.test(key))
    return only(value, ['id', 'edition', 'mode']) && validId(value.id) && typeof value.edition === 'string' && ['all', 'picks'].includes(value.mode);
  return /^openband\.lineup\.completed\.v1\.\d+-\d+-\d+\.[\w-]+$/.test(key) && value === '1';
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('openband-public', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('reader');
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      request.onsuccess = () => request.result.close();
      reject(Error('Storage is busy.'));
    };
    request.onsuccess = () => resolve(request.result);
  });
}

function transaction(db, operation, mode = 'readwrite') {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('reader', mode);
    const result = operation(tx.objectStore('reader'));
    tx.oncomplete = () => resolve(result?.result);
    tx.onabort = () => reject(tx.error);
  });
}

export async function createLocalReader({ sample = false } = {}) {
  let db, channel;
  const data = new Map();
  const get = key => data.get(key);
  const entries = prefix => [...data].filter(([key]) => key.startsWith(prefix));
  const enabled = () => get('enabled') !== false;
  const expired = (key, value) => {
    const cutoff = Date.now() - ageLimit;
    if (key.startsWith('signal:')) return Date.parse(value.updated_at) < cutoff;
    if (key.startsWith('openband.lineup.completed.')) {
      const [year, month, day] = key.split('.')[4].split('-').map(Number);
      return Date.UTC(year, month - 1, day) < cutoff;
    }
    return false;
  };
  function temporary() {
    db?.close();
    db = null;
    const note = document.querySelector('#storage-note');
    if (note) note.hidden = false;
  }
  // Separate keys keep independent saves and progress updates from overwriting
  // each other. The memory mirror also supports storage-disabled browsers.
  async function change(pairs, clear = false) {
    if (clear) data.clear();
    for (const [key, value] of pairs) {
      if (value === undefined) data.delete(key);
      else data.set(key, value);
    }
    if (!db) return;
    try {
      await transaction(db, store => {
        if (clear) store.clear();
        for (const [key, value] of pairs) {
          if (value === undefined) store.delete(key);
          else store.put(value, key);
        }
      });
      channel?.postMessage(clear ? null : pairs.map(([key]) => key));
    } catch { temporary(); }
  }
  const set = (key, value) => change([[key, value]]);
  if (!sample) try {
    db = await openDatabase();
    db.onversionchange = temporary;
    await transaction(db, store => {
      const cursor = store.openCursor();
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (!row) return;
        if (valid(row.key, row.value) && !expired(row.key, row.value)) data.set(row.key, row.value);
        else row.delete();
        row.continue();
      };
    });
  } catch { temporary(); }
  if (db && typeof BroadcastChannel === 'function') {
    try {
      channel = new BroadcastChannel('openband-public');
      channel.onmessage = async ({ data: keys }) => {
        if (!db) return;
        if (keys === null) return location.reload();
        try {
          await Promise.all(keys.map(async key => {
            const value = await transaction(db, store => store.get(key), 'readonly');
            if (valid(key, value)) data.set(key, value);
            else data.delete(key);
          }));
          if (keys.some(k => k.startsWith('save:'))) window.dispatchEvent(new Event('openband:saves'));
          if (keys.includes('creators')) window.dispatchEvent(new Event('openband:creators-changed'));
        } catch { temporary(); }
      };
    } catch { /* Some browsers disable cross-tab messages. */ }
  }

  function profile() {
    return {
      rules: get('rules') || [], topics: get('topics') || [], muted: get('muted') || [], publishers: get('publishers') || [],
      signals: entries('signal:').filter(pair => !expired(...pair)).map(([, item]) => item),
    };
  }
  function interaction(item, patch) {
    const key = 'signal:' + item.id;
    const previous = get(key);
    // Returning to something cannot extend the lifespan of an endorsement.
    const passive = patch.opened || patch.compared;
    const value = {
      ...previous, id: item.id, title: item.title, publisher: item.title_source || item.source,
      topic: window.OpenbandLineup.topicOf(item), ...patch,
      updated_at: passive && previous ? previous.updated_at : new Date().toISOString(),
    };
    const active = value.intent || value.worth || value.rating || value.opened || value.saved || value.compared;
    return [key, active ? value : undefined];
  }
  function signal(item, patch) {
    if (enabled()) return change([interaction(item, patch)]);
  }
  async function save(item, saving) {
    const { camp_pools, ...snapshot } = item;
    if (saving && !publicItem(snapshot)) throw Error('Cannot save this item.');
    const changes = [['save:' + item.id, saving ? { item: snapshot, saved: Date.now() } : undefined]];
    if (enabled()) changes.push(interaction(item, { saved: saving }));
    await change(changes);
  }
  function classify(item) {
    return { ...item, topic: window.OpenbandLineup.topicOf(item) };
  }
  function picks(stories, reads) {
    const preferences = profile();
    const grouped = selectEdition(stories.map(classify), preferences);
    const covered = new Set(stories.flatMap(s => s.articles.map(a => a.id)));
    const links = reads.filter(a => !covered.has(a.id));
    const singles = selectEdition(links.map(classify), preferences, Date.now(), 3);
    const originals = new Map(links.map(a => [a.id, a]));
    return {
      ...grouped, omitted: [...grouped.omitted, ...singles.omitted],
      singles: singles.selected.map(a => ({ item: originals.get(a.id), reason: a.reason, depth: a.depth })),
    };
  }
  function videoItem(video, name) {
    return classify({ ...video, videoId: video.id, id: 'video_' + video.id, source: name });
  }
  function filterMedia(items) {
    const assess = evaluator(profile());
    return items.map(item => ({ item, ...assess(item) }));
  }
  function reset() {
    return change([...entries('signal:').map(([key]) => [key, undefined]),
      ['rules'], ['topics'], ['muted'], ['publishers'], ['welcomed'], ['openband.lineup.position.v1.personal']]);
  }
  function backup() {
    return JSON.stringify({ version: 1, records: [...data].filter(pair => !expired(...pair)) });
  }
  async function restore(file) {
    if (!db) throw Error('Storage unavailable.');
    if (file.size > 20 * 1024 * 1024) throw Error('Backup too large.');
    const parsed = JSON.parse(await file.text());
    if (parsed.version !== 1 || !Array.isArray(parsed.records) ||
        !parsed.records.every(pair => Array.isArray(pair) && pair.length === 2 && valid(...pair))) {
      throw Error('Invalid backup.');
    }
    if (confirm('Replace all Openband public reader data on this device with this backup?')) {
      await change(parsed.records.filter(pair => !expired(...pair)), true);
      if (db) location.reload();
      else throw Error('Storage unavailable.');
    }
  }
  return {
    sample, topics, profile, get, set, change, enabled, signal, picks, videoItem, filterMedia, reset, backup, restore, save, validatePublic,
    saved: () => entries('save:').map(([, value]) => value),
    persistent: () => Boolean(db),
    clear: () => change([], true),
  };
}
