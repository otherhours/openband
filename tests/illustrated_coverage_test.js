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
  assert.equal(brief({articles, owners: [['News Group', 2]]}), 'News Group owns 2 of the 3 outlets covering this story.');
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
