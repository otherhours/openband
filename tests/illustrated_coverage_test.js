import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import source from '../reader/web/coverage.js' with { type: 'text' };

const window = {};
runInNewContext(source, { window });
const {compare, blindspotEvidence} = window.OpenbandCoverage;
const article = (source_id, title) => ({ source: source_id, source_id, title });

Deno.test('compares actual headline wording once per outlet and surfaces an additional reported detail', () => {
  const title = 'Museum reopens after repairs';
  const result = compare({title, title_source: 'BBC', articles: [
    article('ABC', title.toUpperCase() + '.'), article('ABC', title),
    article('BBC', title), article('UPI', 'Museum reopens after repairs with a new sculpture garden'),
  ]});
  assert.equal(result.lead.article.source, 'BBC');
  assert.equal(result.lead.outlets.length, 2);
  assert.equal(result.alternate.article.source, 'UPI');
  assert.equal(result.remaining.length, 0);
});

Deno.test('preserves question, amount and order changes; shared wording alone has no counterpoint', () => {
  const title = 'City raises fare by $2.50';
  const {lead, alternate, remaining} = compare({title, articles: [
    article('A', title), article('B', title), article('C', title + '?'),
    article('D', 'City raises fare by $250'), article('E', 'Fare raises city by $2.50'),
  ]});
  assert.equal(lead.outlets.length, 2);
  assert.equal(alternate.article.source, 'D');
  assert.equal(remaining.length, 2);
  const identical = compare({title, articles:[article('A', title), article('B', title)]});
  assert.equal(identical.alternate, undefined);
  assert.equal(identical.remaining.length, 0);
});

Deno.test('reports side-specific denominators and abstains for an absent or invalid sample', () => {
  const story = {camp_counts: {left: 4}};
  assert.equal(blindspotEvidence(story, {left:20, right:10}), 'Left 4 of 20 (20%) · Right 0 of 10 (0%) of responding outlets');
  assert.equal(blindspotEvidence(story, {left:20, right:0}), null);
  assert.equal(blindspotEvidence(story, {left:2, right:10}), null);
  assert.equal(blindspotEvidence(story, {}), null);
  assert.equal(blindspotEvidence({...story, added_by:'search'}, {left:20, right:10}), null);
});

Deno.test('public coverage briefs use measured headline, country and ownership counts', () => {
  const brief = window.OpenbandCoverage.coverageBrief;
  const articles = [article('A', 'Space mission launches.'), article('B', 'SPACE MISSION LAUNCHES')];
  assert.equal(brief({articles}), 'All 2 outlets in this edition used the same headline.');
  articles.push(article('C', 'A new mission to the moon'));
  assert.equal(brief({articles, countries: ['US', 'UK']}), 'Coverage spans 2 countries and 2 distinct headlines.');
  assert.equal(brief({articles, owners: [['News Group', 2]]}), 'News Group is listed as owner of 2 of the 3 outlets covering this story.');
});

Deno.test('flipped coverage keeps the selected outlet first and compares distinct wording', () => {
  const title = 'Council adopts new budget';
  const articles = [article('A', title), article('B', title), article('C', 'New library gets funding')];
  const story = {title, articles};
  const result = compare(story, articles[2]);
  assert.equal(result.lead.article, articles[2]);
  assert.equal(result.alternate.outlets.length, 2);
  assert.equal(result.remaining.length, 0);
  assert.equal(compare(story, articles[1]).lead.article, articles[1]);
  assert.equal(compare(story).lead.article, articles[0]);
});

Deno.test('word highlights preserve the headline and distinguish changes to quantities and negation', () => {
  const title = 'Council will NOT raise fares by $3.';
  const parts = window.OpenbandCoverage.distinctWords(title, 'Council will raise fares by $2');
  assert.equal(parts.map(part => part.text).join(''), title);
  assert.deepEqual(Array.from(parts.filter(part => part.distinct), part => part.text), ['NOT', '3']);
});

Deno.test('timeline respects offsets, retains ties and keeps undated outlets last without reordering the edition', () => {
  const articles = [null, '2026-12-14T10:00:00-05:00', '2026-12-14T14:00:00Z', '2026-12-14T15:00:00Z', undefined]
    .map((published, id) => ({id, published}));
  assert.deepEqual(Array.from(window.OpenbandCoverage.chronology(articles), a => a.id), [2, 1, 3, 0, 4]);
  assert.deepEqual(articles.map(a => a.id), [0, 1, 2, 3, 4]);
});

// A source reuses its URL when an editor changes a headline. Changing the
// edition's first article can independently change the cluster ID.
const report = (id, title = 'Harbor bridge opens Monday') => ({
  id: 'report-' + id, source_id: id, source: 'Outlet ' + id, title,
  url: 'https://example.org/reports/' + id, published: '2026-12-13T09:00:00Z',
});
const story = (id, ...articles) => ({id, articles});
const saved = {saved: Date.parse('2026-12-13T10:00:00Z'), item: story('old', report('a'), report('b'))};
const later = (stories, record = saved, generated = '2026-12-14T10:00:00Z') =>
  window.OpenbandCoverage.savedChanges({stories, meta: {generated}})(record);

Deno.test('tracks a new outlet and a changed headline across story ID churn without changing either edition', () => {
  const a = report('a', 'Harbor bridge will not open Monday');
  const b = {...report('b', 'HARBOR BRIDGE OPENS MONDAY.'), source: 'Updated name'};
  const c = report('c');
  const current = story('different', c, b, a);
  const before = JSON.stringify([current, saved]);
  const changes = later([current]);
  assert.equal(changes.story, current);
  assert.equal(changes.matches, 2);
  assert.equal(changes.revisions.length, 1);
  assert.equal(changes.revisions[0].before, saved.item.articles[0]);
  assert.equal(changes.revisions[0].after, a);
  assert.equal(changes.additions.length, 1);
  assert.equal(changes.additions[0], c);
  assert.equal(JSON.stringify([current, saved]), before);
});

Deno.test('a comparable later edition needs two distinct source links in one unambiguous cluster', () => {
  const a = report('a'), b = report('b'), c = report('c');
  const next = story('old', a, b, c);
  for (const current of [
    [story('old', report('x'), report('y'))], // same story ID and words only
    [story('old', a, c)],
    [story('old', a, {...b, url: b.url + '?edition=2'}, c)],
    [story('old', a, {...b, source_id: 'x'}, c)],
    [story('old', a, {...b, published: '2026-12-30T09:00:00Z'}, c)],
    [next, story('other', a, report('x'))],
    [next, story('old', report('x'), report('y'))],
    [story('one', a, c), story('two', b, report('x'))],
    [story('old', a, a, c)],
  ]) assert.equal(later(current), null);
  assert.equal(later([next], saved, '2026-12-12T09:00:00Z'), null);
  assert.equal(later([next], { ...saved, item:a }), null);
  assert.equal(later([next], {...saved, item:story('old', a, a)}), null);
});

Deno.test('no alert for lead changes, feed gaps or a different representative from the same publisher', () => {
  const a = report('a'), b = report('b'), c = report('c');
  const record = { ...saved, item: story('old', a, b, c) };
  assert.equal(later([story('other', b, a)], record), null);
  assert.equal(later([story('other', b, a, {...c, url:c.url + '/other', id:'new', title:'Different report'})], record), null);
  const split = [story('first', a, b, report('d')), story('second', c, report('e'))];
  assert.equal(later(split, record), null);
});

Deno.test('only attribute outlets when the contemporaneous source directory agrees with owner counts', () => {
  const {ownerGroups} = window.OpenbandCoverage;
  const story = {owners:[['Shared', 2], ['Other', 1]], articles:[report('a'), report('b'), report('c')]};
  const sources = [{id:'a', owner:'Shared'}, {id:'b', owner:'Other'}, {id:'c', owner:'Shared'}];
  assert.deepEqual(Array.from(ownerGroups(story, sources).get('Shared')), ['Outlet a', 'Outlet c']);
  assert.equal(ownerGroups(story, null), null);
  assert.equal(ownerGroups(story, sources.slice(1)), null);
  assert.equal(ownerGroups(story, [...sources, sources[0]]), null);
  assert.equal(ownerGroups(story, sources.map(s => ({...s, owner:'Other'}))), null);
});
