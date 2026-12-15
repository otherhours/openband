import { publicItem, validatePublic } from './public-edition.js';
import { classify, filterRows, parseRule, validRules } from './filters.js';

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
  if (key === 'rules') return strings(value) && value.length <= 64; // Previous reader
  if (key === 'filters') return validRules(value);
  if (key === 'hideOpened') return typeof value === 'boolean';
  if (key === 'editionSort') return ['date', 'coverage'].includes(value);
  if (key.startsWith('hidden:') || key.startsWith('opened:')) {
    const opened = key.startsWith('opened:');
    return only(value, opened ? ['id', 'title', 'members', 'at'] : ['id', 'title', 'members']) &&
      (value.members === undefined || (Array.isArray(value.members) && value.members.length <= 1000 && value.members.every(validId))) &&
      validId(value.id) && key === (opened ? 'opened:' : 'hidden:') + value.id &&
      strings([value.title]) && (!opened || (Number.isFinite(value.at) && value.at <= Date.now() + 60000));
  }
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
    if (key.startsWith('opened:')) return value.at < cutoff;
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
          if (keys.some(k => ['filters', 'enabled', 'hideOpened'].includes(k) || k.startsWith('hidden:') || k.startsWith('opened:'))) {
            window.dispatchEvent(new Event('openband:filters-changed'));
          }
          if (keys.includes('creators')) window.dispatchEvent(new Event('openband:creators-changed'));
        } catch { temporary(); }
      };
    } catch { /* Some browsers disable cross-tab messages. */ }
  }

  // Migrate explicit exclusions only. Never reinterpret a rating, save,
  // follow or previous reading history as a filter.
  if (!get('filters')) {
    const prior = get('rules') || [];
    const migrated = [...prior.filter(rule => parseRule(rule)), ...(get('muted') || []).map(t => 'Hide topic ' + t)];
    const exclusions = entries('signal:').filter(([, s]) => s.intent === 'skip')
      .map(([, s]) => ['hidden:' + s.id, { id: s.id, title: s.title }]);
    await change([['filters', [...new Set(migrated)]], ...exclusions]);
  }

  function profile() {
    return {
      rules: get('filters') || [],
      hidden: entries('hidden:').map(([, item]) => item),
      opened: get('hideOpened') ? entries('opened:').filter(pair => !expired(...pair)).map(([, item]) => item) : [],
    };
  }
  function identity(item) {
    const value = { id: item.id, title: item.title };
    if (item.articles) value.members = item.articles.map(article => article.id);
    return value;
  }
  function opened(item) {
    if (!enabled() || !get('hideOpened')) return;
    return set('opened:' + item.id, { ...identity(item), at: Date.now() });
  }
  async function save(item, saving) {
    const { camp_pools, tags, ...snapshot } = item;
    if (snapshot.articles) snapshot.articles = snapshot.articles.map(({ tags, ...article }) => article);
    if (saving && !publicItem(snapshot)) throw Error('Cannot save this item.');
    await set('save:' + item.id, saving ? { item: snapshot, saved: Date.now() } : undefined);
  }
  const cached = new WeakMap();
  function describe(item) {
    if (!cached.has(item)) cached.set(item, classify(item, window.OpenbandLineup.topicOf(item)));
    return cached.get(item);
  }
  function videoItem(video, name) {
    return { ...video, videoId: video.id, id: 'video_' + video.id, source: name };
  }
  function filterMedia(items) {
    return filterRows(items.map(describe), enabled() ? profile() : {});
  }
  function clearOpened() {
    return change([...entries('opened:'), ...entries('signal:')].map(([key]) => [key]));
  }
  function reset() {
    const records = [...entries('hidden:'), ...entries('opened:'), ...entries('signal:')];
    return change([...records.map(([key]) => [key]), ['filters', []], ['hideOpened'], ['rules'],
      ['topics'], ['muted'], ['publishers'], ['welcomed'], ['openband.lineup.position.v1.personal']]);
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
    sample, topics, profile, get, set, change, enabled, identity, opened, clearOpened, describe, videoItem, filterMedia, reset, backup, restore, save, validatePublic,
    saved: () => entries('save:').map(([, value]) => value),
    persistent: () => Boolean(db),
    clear: () => change([], true),
  };
}
