import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickStories } from '../supabase/functions/daymark/story-picks.js';

const now = Date.parse('2026-12-14T12:00:00Z');
const story = (id, topic, publisher, title = `${topic} report number ${id}`) => ({ id, title, topic, title_source: publisher, last_published: '2026-12-14T00:00:00Z', articles: [{ id: `article-${id}`, source: publisher, title }] });
const stories = [story('1', 'science', 'One'), story('2', 'culture', 'Two'), story('3', 'science', 'Three'), story('4', 'world', 'Four'), story('5', 'business', 'Five'), story('6', 'sports', 'Six'), story('7', 'culture', 'Seven'), story('8', 'science', 'Eight')];

test('cold start returns six deterministic whole stories with reasons and diversity', () => {
  const picks = pickStories(stories, {}, now);
  assert.equal(picks.length, 6);
  assert.deepEqual(picks, pickStories([...stories].reverse(), {}, now));
  assert.ok(picks.every(item => item.articles.length && item.reason));
  assert.ok(new Set(picks.map(item => item.topic)).size >= 4);
});

test('follows and recent likes change ranking; muted and consumed stories are excluded', () => {
  const science = pickStories(stories, { topics: ['science'], signals: [{ id: 'old', title: 'science laboratory discovery', topic: 'science', publisher: 'One', rating: 1, updated_at: '2026-12-14' }] }, now);
  const culture = pickStories(stories, { topics: ['culture'], publishers: ['Two'] }, now);
  assert.equal(science[0].topic, 'science');
  assert.equal(culture[0].topic, 'culture');
  const filtered = pickStories(stories, { muted: ['science'], signals: [{ id: '2', rating: -1 }, { id: 'article-4', opened: true }] }, now);
  assert.ok(filtered.every(item => item.topic !== 'science' && item.id !== '2' && item.id !== '4'));
});

test('deduplicates event headlines and includes unfamiliar coverage when possible', () => {
  const pool = Array.from({ length: 7 }, (_, i) => story(String(i), `topic${i}`, 'Known', `Distinct headline about topic ${i}`));
  pool.push(story('8', 'other', 'New', 'Another entirely different development today'));
  pool.push(story('9', 'other', 'New', 'Another entirely different development today'));
  const picks = pickStories(pool, { publishers: ['Known'] }, now);
  assert.ok(picks.some(item => item.title_source === 'New'));
  assert.equal(picks.filter(item => item.title.includes('Another entirely')).length, 1);
});

test('recent interests decay and explicit dislikes outweigh saves', () => {
  const pair = [
    story('a', 'science', 'New', 'The science of supernovas'),
    story('b', 'culture', 'Art', 'The art of glass blowing'),
  ];
  const signal = {id:'seen', topic:'culture', publisher:'Other', saved:true, updated_at:'2026-12-14'};
  assert.equal(pickStories(pair, {signals:[signal]}, now)[0].id, 'b');
  assert.equal(pickStories(pair, {signals:[{...signal, rating:-1}]}, now)[0].id, 'a');
  assert.equal(pickStories(pair, {signals:[{...signal, updated_at:'2020-01-01'}]}, now)[0].id, 'a');
});

for (const history of [false, true]) {
  test('preserves material headline changes and suppresses repeats ' + (history ? 'after reading' : 'within a slate'), () => {
    const lead = story('1', 'world', 'One', 'Council will raise transit fares by 5 percent');
    const profile = history ? {signals: [{id: lead.id, title: lead.title, opened: true, updated_at: lead.last_published}]} : {};
    const pool = history ? [] : [lead];
    for (const [change, expected] of [
      ['Council will raise transit fares by 8 percent', true],
      ['Council will not raise transit fares by 5 percent', true],
      ['Council will raise transit fares by 5 percent.', false],
      ['COUNCIL will raise transit fares by 5 percent', false],
    ]) {
      const picks = pickStories([...pool, story('2', 'world', 'Two', change)], profile, now);
      assert.equal(picks.some(item => item.id === '2'), expected, change);
    }
  });
}

test('a changed scale or spelled-out number can distinguish a follow-up', () => {
  for (const [amount, revision] of [['five million', 'eight million'], ['5 million', '5 billion'], ['5', '-5']]) {
    const headline = value => 'Government approves ' + value + ' dollars in emergency disaster aid';
    const prior = { id: 'old', title: headline(amount), opened: true };
    const next = story('new', 'world', 'Two', headline(revision));
    assert.equal(pickStories([next], { signals: [prior] }, now).length, 1);
  }
});

test('two interest profiles retain changed details without resurfacing punctuation or case variants', () => {
  const measures = { changes: 0, repeats: 0, topics: 0, publishers: 0 };
  for (let value = 1; value <= 20; value++) {
    const subject = value % 2 ? 'Council' : 'Board';
    const title = subject + ' will raise transit fares by ' + value + ' percent';
    const topics = ['city', 'city', 'city', 'city', 'science', 'culture', 'markets', 'sports'];
    const pool = [
      title.replace(String(value), String(value + 1)), title.replace('will', 'will not'),
      title + '.', title.toUpperCase(), 'Ocean scientists chart reef', 'Museum acquires rare landscape',
      'Traders survey oil market', 'Athletes return for training',
    ].map((headline, j) => story(String(j), topics[j], 'Outlet ' + j, headline));
    const picks = pickStories(pool, {
      topics: value % 2 ? ['city'] : ['science'],
      signals: [{ id: 'old', title, opened: true, updated_at: new Date(now).toISOString() }],
    }, now);
    measures.changes += picks.filter(item => ['0', '1'].includes(item.id)).length;
    measures.repeats += picks.filter(item => ['2', '3'].includes(item.id)).length;
    measures.topics += new Set(picks.map(item => item.topic)).size;
    measures.publishers += new Set(picks.map(item => item.title_source)).size;
  }
  assert.deepEqual(measures, { changes: 40, repeats: 0, topics: 100, publishers: 120 });
});
