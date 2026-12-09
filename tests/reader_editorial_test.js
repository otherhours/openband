import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import editorial from '../reader/web/editorial.js' with { type: 'text' };
import watchSource from '../reader/web/watch.js' with { type: 'text' };

const window = {};
runInNewContext(editorial, { window, URL, Intl });
const { bestFollowup, brief } = window.OpenbandEditorial;

const story = {
  title: 'Voyager probe team repairs backup thrusters in deep space',
  last_published: '2026-12-09',
  articles: [{ title: 'Voyager probe team repairs backup thrusters in deep space', url: 'https://example.com/mission' }],
};
const read = {
  id: 'r1', source: 'Mission desk', title: 'Inside the Voyager backup thrusters repair',
  excerpt: 'The Voyager probe team revived the backup propulsion system after a transmitter failed.',
  url: 'https://example.org/guide', published: '2026-12-08',
};
const channel = 'UCaaaaaaaaaaaaaaaaaaaaaa';
const other = 'UCbbbbbbbbbbbbbbbbbbbbbb';
const video = { id: 'aaaaaaaaaaa', channel_id: channel, title: 'How the Voyager team repaired the probe’s thrusters', published: '2026-12-08' };
const watch = { channels: [{ id: channel, name: 'Space' }], videos: [video] };

Deno.test('related reading matches an actual event and rejects lookalikes, the lead, and stale coverage', () => {
  assert.equal(bestFollowup(story, { reads: [read] }).item, read);
  for (const variant of [
    { ...read, url: 'https://example.com/mission' },
    { ...read, title: story.title },
    { ...read, published: '2025-12-08' },
    { ...read, title: 'Five facts about space travel', excerpt: 'A team looks at space research.' },
    { ...read, url: 'javascript:alert(1)' },
  ]) assert.equal(bestFollowup(story, { reads: [variant] }), null);
  assert.equal(bestFollowup(story, {}), null);
});

Deno.test('a relevant followed upload works without Deep reads', () => {
  assert.equal(bestFollowup(story, { watch }).item, video);
  assert.equal(bestFollowup(story, { watch: { ...watch, channels: [] } }), null);
  assert.equal(bestFollowup(story, { watch: { ...watch, videos: [{ ...video, id: 'invalid' }] } }), null);
});

Deno.test('a shared game or institution on its own cannot link different events', () => {
  const ban = { title: 'Iraq bans Grand Theft Auto VI',
    articles: [{ title: 'Banning Grand Theft Auto amid controversy' }] };
  const graphics = { ...video, title: 'Grand Theft Auto graphics on consoles' };
  assert.equal(bestFollowup(ban, { watch: { ...watch, videos: [graphics] } }), null);
  const staff = { title: 'Communications director to depart White House',
    articles: [{ title: 'Trump communications director to leave White House' }] };
  const display = { ...read, title: 'White House unveils display about Trump’s successor', excerpt: '' };
  assert.equal(bestFollowup(staff, { reads: [display] }), null);
});

Deno.test('a brief uses the complete attributed copy and rejects teasers or unfinished extracts', () => {
  const article = { source: 'Sports desk', title: 'Marathon champion wins in Berlin', summary:
    'The Kenyan runner crossed the finish line in two hours and one minute. He finished nearly a minute ahead of his nearest rival.' };
  assert.equal(brief(article), article.summary);
  for (const copy of [article.summary.slice(0, -1), article.summary + ' Read more.', 'Click to find out who won the race.', 'Will he win another? Read our analysis.']) {
    assert.equal(brief({ ...article, summary: copy }), null);
  }
  assert.equal(brief({ ...article, source: '' }), null);
  assert.equal(brief(undefined), null);
});

Deno.test('related videos honor creator preferences, use static snapshots offline, and share the published fetch', async () => {
  const feed = {
    channels: [ { id: channel, name: 'Space' }, { id: other, name: 'Other' } ],
    videos: [video, { ...video, id: 'bbbbbbbbbbb', channel_id: other }],
  };
  const context = { addEventListener() {}, OpenbandWatchSnapshot: feed };
  let requests = 0;
  runInNewContext(watchSource, {
    window: context, URL, localStorage: { getItem: () => JSON.stringify([
      { id: channel, name: 'Space', enabled: false }, { id: other, name: 'Other', enabled: true }]) },
    fetch: async () => { requests++; return new Response(JSON.stringify(feed)); },
  });
  const api = context.OpenbandWatch;
  const included = await api.relatedFeed({ static: true });
  assert.deepEqual(Array.from(included.videos, item => item.id), ['bbbbbbbbbbb']);
  assert.equal(requests, 0);
  await Promise.all([api.relatedFeed({ hosted: true, edition: '2026-12-09' }), api.relatedFeed({ hosted: true, edition: '2026-12-09' })]);
  assert.equal(requests, 1);
});
