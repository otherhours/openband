import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import source from '../web/reading-session.js' with { type: 'text' };

function reader({ heights, pilot = false }) {
  const listeners = new Map();
  const stored = new Map();
  const sent = [];
  let y = 0;
  const window = {
    OpenbandPilot: { active: () => pilot },
    addEventListener: (type, handler) => listeners.set(type, handler),
    get scrollY() { return y; },
    scrollTo: (_, value) => { y = value; },
  };
  const top = 300;
  const blocks = heights.map((height, index) => ({
    textContent: `Paragraph ${index}`, querySelector: () => null,
    getBoundingClientRect() {
      const start = top + heights.slice(0, index).reduce((sum, h) => sum + h, 0) - y;
      return { top: start, bottom: start + height, height };
    },
  }));
  const body = {
    isConnected: true, querySelectorAll: () => blocks,
    getBoundingClientRect: () => ({ top: top - y, height: heights.reduce((sum, h) => sum + h, 0) }),
  };
  const history = { state: {}, replaceState: value => { history.state = value; } };
  const storage = { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value) };
  runInNewContext(source, {
    window, history, location: new URL('https://openband.test/?article=8'),
    document: { addEventListener() {}, querySelector: selector => selector.includes(':not(') ? null : body }, localStorage: storage,
    innerHeight: 750, clearTimeout, setTimeout, URL, URLSearchParams,
  });
  return {
    reading: window.OpenbandReading, window, listeners, stored, history, sent,
    api: (path, point) => { sent.push({path, ...point}); return Promise.resolve({}); },
  };
}

Deno.test('reader saves the paragraph and fraction, then restores it on a narrower device', () => {
  const first = reader({ heights: [120, 300, 190] });
  first.reading.open({ id: 8, full_text: true }, first.api);
  first.listeners.get('wheel')({ type: 'wheel' });
  first.window.scrollTo(0, 450);
  first.listeners.get('scroll')();
  first.reading.leave();
  const point = first.sent[0];
  assert.equal(point.path, 'articles/8/progress');
  assert.equal(point.paragraph, 1);
  assert.equal(point.offset, 0.5);
  assert.ok(first.stored.has('openband.article-position.8'));

  const second = reader({ heights: [200, 500, 300] });
  second.reading.open({ id: 8, reading_position: point, full_text: false }, second.api);
  assert.equal(second.window.scrollY, 0);
  second.reading.contentReady(false); // A partial preview cannot replace full-text progress.
  assert.equal(second.window.scrollY, 0);
  second.reading.contentReady(true);
  assert.equal(second.window.scrollY, 630);
  second.reading.leave();
  assert.equal(second.sent.length, 0);
});

Deno.test('history return wins over account position and pilot state is isolated', () => {
  const visit = reader({ heights: [200, 500, 300], pilot: true });
  const saved = { position: 0.7, paragraph: 2, offset: 0, updated_at: '2026-12-02T00:00:00.000Z' };
  visit.reading.open({ id: 8, reading_position: saved, full_text: true }, visit.api,
    { restore: { readingPoint: { ...saved, position: 0.1, paragraph: 0, offset: 0.5 } } });
  assert.equal(visit.window.scrollY, 280);
  visit.listeners.get('wheel')({ type: 'wheel' });
  visit.window.scrollTo(0, 500);
  visit.listeners.get('scroll')();
  visit.reading.leave();
  assert.equal(visit.stored.has('openband.pilot.article-position.8'), true);
  assert.equal(visit.stored.has('openband.article-position.8'), false);
});
