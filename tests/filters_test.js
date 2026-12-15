import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, filterRows, newsItems, orderRows, parseRule, suggestions, validRules } from '../supabase/functions/daymark/filters.js';
import { edition, watch } from './public_fixture.js';

const now = Date.parse(edition.meta.generated);
const article = (title, extra) => ({ id: 'a', title, source: 'Observer', ...extra });
const video = (title, extra) => ({ ...watch.videos[0], title, source: 'Field trips', ...extra });
const assess = (item, ...rules) => filterRows([classify(item)], {rules}, now)[0];
const hidden = (item, ...rules) => assess(item, ...rules).excluded;

test('the full pool passes by default, regardless of engagement or the number of outlets', () => {
  const items = newsItems(edition);
  assert.equal(items.length, 12); // The one read is a member of story 1.
  const rows = items.map(item => classify(item, 'science'));
  const noise = { signals: [{ id: items[0].id, rating: -1 }], publishers: ['Other'], topics: ['politics'] };
  assert.deepEqual(filterRows(rows, noise), filterRows(rows));
  assert.equal(filterRows(rows).filter(row => !row.excluded).length, 12);
  assert.equal(filterRows(rows, {rules:['Hide science']}).filter(row => !row.excluded).length, 0);
});

test('subject exclusions include alternate headlines, aliases and feed labels on opaque videos', () => {
  const rule = 'Hide Prime Energy OR Logan Paul';
  const story = { ...edition.stories[0], articles: [article('PRIME-Hydration collapses'), article('What happened?')] };
  for (const item of [story, article('Logan Paul’s new product'), video('The hydration mystery', {tags:['Prime Energy']})]) {
    assert.deepEqual(assess(item, rule).reasons, [rule]);
    assert.equal(hidden(item, 'Hide phrase "Prime Energy"'), false);
  }
  for (const title of ['Amazon Prime Day discounts', 'Prime minister sets energy policy', 'Logan Paulson']) {
    assert.equal(hidden(article(title), rule), false);
  }
  const row = classify(video('The hydration mystery', {tags:['Prime Energy', 'Logan Paul']}));
  const choices = suggestions(row).map(s => s.rule);
  assert.ok(choices.includes('Hide topic "Prime Energy"') && choices.includes('Hide topic "Logan Paul"'));
  assert.ok(choices.every(rule => parseRule(rule).matches(row, now)));
});

test('a narrow name never expands into the rest of a topic', () => {
  for (const [name, topic, other] of [
    ['NASA', 'space', 'Astronomy team maps a planet'], ['Wimbledon', 'sports', 'ATP Tour finals'],
    ['Bitcoin', 'finance', 'Ethereum futures soar'], ['ChatGPT', 'technology', 'Machine learning for artists'],
  ]) {
    assert.ok(hidden(article(other), 'Hide ' + topic));
    assert.ok(hidden(article(name), 'Hide ' + name));
    assert.equal(hidden(article(other), 'Hide ' + name), false);
  }
});

test('AND, OR, NOT and exceptions preserve independent hard exclusions', () => {
  const main = 'Hide Prime Energy unless business implications';
  const analysis = article('The economics of Prime Energy');
  assert.equal(hidden(analysis, main), false);
  assert.equal(hidden(analysis, 'Only show me Prime Energy if business implications'), false);
  assert.deepEqual(assess(analysis, main, 'Hide publisher Observer').reasons, ['Hide publisher Observer']);
  assert.ok(hidden(article('Prime Energy downfall'), main));
  assert.ok(hidden(article('Bitcoin price prediction'), 'Hide (crypto AND price speculation) OR celebrity gossip'));
  assert.equal(hidden(article('Bitcoin protocol update'), 'Hide crypto AND price speculation OR celebrity gossip'), false);
  assert.ok(hidden(article('NBA playoffs'), 'Hide sports AND NOT tennis'));
  assert.equal(hidden(article('Wimbledon 2026'), 'Hide sports unless tennis'), false);
  assert.ok(hidden(article('Wimbledon 2026'), 'Hide sports unless tennis', 'Hide Wimbledon'));
});

test('publisher, creator, format, intent and location are independently addressable', () => {
  assert.ok(hidden(article('Unrelated', {source:'News and Views'}), 'Hide publisher "News and Views"'));
  assert.equal(hidden(article('Field trips'), 'Hide creator Field trips'), false);
  assert.ok(hidden(video('Unrelated'), 'Hide creator Field trips'));
  assert.ok(hidden(video('Unrelated', {source:'Logan Paul'}), 'Hide Logan Paul'));
  assert.equal(hidden(video('Unrelated', {source:'Logan Paul'}), 'Hide phrase "Logan Paul"'), false);
  assert.equal(hidden(video('Unrelated'), 'Hide publisher Field trips'), false);
  assert.ok(hidden(video('My reaction to the news'), 'Hide format reaction videos'));
  assert.ok(hidden(video('Weekly roundup', {tags:['Promotional content']}), 'Hide intent promotional content'));
  assert.ok(hidden(article('School board meets'), 'Hide local news unless New York'));
  assert.equal(hidden(article('Brooklyn school board meets'), 'Hide local news unless New York'), false);
});

test('strict cutoffs, unknowns and coverage counts', () => {
  const time = 'Hide videos over 30 minutes';
  assert.ok(hidden(video('A'), 'Hide videos over 30 minutes OR videos with unknown length'));
  assert.equal(hidden(video('A'), time, 'Hide NOT videos over 30 minutes'), false);
  assert.equal(hidden(video('A', {duration_seconds:1800}), time), false);
  assert.ok(hidden(video('A', {duration_seconds:1801}), time));
  assert.equal(hidden(article('A'), 'Hide older than 2 days', 'Hide NOT older than 2 days'), false);
  assert.ok(hidden(article('A', {published:'2026-12-11'}), 'Hide items older than 2 days'));
  assert.ok(hidden(edition.stories[0], 'Hide stories with fewer than 4 outlets'));
  assert.ok(hidden(edition.stories[0], 'Only show major developments in space'));
  assert.equal(hidden({...edition.stories[0], outlet_count: 5}, 'Only show major developments in space'), false);
  assert.equal(hidden(article('Court rules on NASA contract'), 'Only show major developments in space'), false);
});

test('one-off exclusions and opt-in repeat removal can use member identities without title collisions', () => {
  const story = edition.stories[0];
  const member = story.articles[0];
  const other = video(member.title);
  for (const key of ['hidden', 'opened']) {
    const pref = { [key]: [{id:story.id, title:story.title, members:[member.id]}] };
    const rows = filterRows([story, member, other].map(i => classify(i)), pref);
    assert.deepEqual(rows.map(row => row.excluded), [true, true, false]);
  }
});

test('date and coverage are deterministic orders, with stable ties', () => {
  const a = classify({...edition.stories[0], outlet_count:6});
  const b = classify(article('Latest', {published:'2026-12-15'}));
  const c = classify(article('Unknown', {id:'b'}));
  assert.deepEqual(orderRows([a, b, c], 'date'), [b, a, c]);
  assert.deepEqual(orderRows([c, b, a], 'coverage'), [a, b, c]);
});

test('incomplete or unsupported instructions cannot activate a rule', () => {
  for (const bad of [null, 'Prefer news', 'Hide', 'Hide videos over 0 minutes', 'Hide publisher',
    'Hide OR', 'Hide NOT', 'Hide a AND', 'Hide (a OR b', 'Hide a unless', 'Hide a unless b unless c',
    'Hide "a', 'Hide a; Hide b', 'Hide ' + 'x'.repeat(236)]) assert.equal(parseRule(bad), null, String(bad));
  assert.ok(validRules(['I don’t care about Logan Paul', 'Hide topic "News and Views"']));
  assert.equal(validRules(Array(501).fill('Hide x')), false);
});

test('rule boundaries, unknown exceptions and overlapping exclusions stay explicit', () => {
  const limit = 'Hide ' + 'x'.repeat(235);
  assert.equal(limit.length, 240);
  assert.ok(parseRule(limit));
  assert.equal(parseRule(limit + 'x'), null);
  assert.ok(validRules(Array.from({length:500}, (_, i) => 'Hide phrase "brand ' + i + '"')));
  const unknown = video('Prime Hydration review');
  const conditional = 'Hide Prime Energy unless videos over 20 minutes';
  assert.equal(hidden(unknown, conditional), false);
  assert.equal(hidden(unknown, 'Hide Prime Energy unless NOT videos over 20 minutes'), false);
  assert.deepEqual(assess(unknown, conditional, 'Hide creator Field trips', 'Hide videos with unknown length').reasons,
    ['Hide creator Field trips', 'Hide videos with unknown length']);
  assert.equal(hidden(video(unknown.title, {duration_seconds:1200}), conditional), true);
  assert.equal(hidden(video(unknown.title, {duration_seconds:1201}), conditional), false);
});
