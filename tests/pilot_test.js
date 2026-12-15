import assert from 'node:assert/strict';
import '../web/pilot.js';
import { paper } from '../web/pilot-editions.js';

Deno.test('the historical dates preserve their sources and include a full-length feature', async () => {
  for (const [day, issue] of Object.entries(paper.editions)) {
    for (const story of issue.stories) {
      assert.ok(paper.threads[story.thread_id]);
      for (const { id } of story.coverage || [{id:story.articleId}]) {
        const article = paper.articles.get(id);
        assert.ok(article.day <= day && article.publisher && article.byline);
        assert.ok(article.url.startsWith('https://'));
      }
    }
    if (issue.feature) assert.ok(paper.articles.get(issue.feature.id).minutes > 0);
  }
  const book = await paper.literarySelection();
  assert.match(book, /Letter 1/);
  assert.ok(book.split(/\s+/).length > 9000);
});

Deno.test('sample follows stay quiet until a later edition, with no future history leaking into the archive', async () => {
  // Deno can persist localStorage between runs. Start each simulated reader
  // in a fresh profile without touching any existing saved sample progress.
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const data = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  } });
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis,'location',{configurable:true,value:{search:'?demo=1'}});
  try {
    const {api} = globalThis.OpenbandPilot;
    await api('edition?date=2022-09-27');
    await api('threads/1/follow',{following:true,story_id:11});
    await api('edition?date=2022-10-03');
    assert.equal((await api('following')).threads[0].unread,false);
    await api('edition?date=2022-10-12');
    assert.equal((await api('following')).threads[0].latest.story_id,31);
    const past = await api('threads/1?through=2022-09-27');
    assert.deepEqual(past.developments.map(d=>d.story_id),[11]);
  } finally {
    if (storage) Object.defineProperty(globalThis, 'localStorage', storage);
    else delete globalThis.localStorage;
    if (previous) Object.defineProperty(globalThis, 'location', previous);
    else delete globalThis.location;
  }
});
