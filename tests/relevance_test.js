import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluator, parseRule, validRules } from '../supabase/functions/daymark/relevance.js';
import { pickStories, selectEdition } from '../supabase/functions/daymark/story-picks.js';
import { edition, watch } from './public_fixture.js';

const now = Date.parse(edition.meta.generated);
const make = (id, title, source = 'Observer', topic = 'business') => ({
  id, title, topic, title_source: source, last_published: edition.meta.generated,
  articles: [{ id: 'a' + id, title, source }],
});
const drama = make('drama', 'The downfall of Prime Energy and Logan Paul');
const analysis = make('analysis', 'How distribution costs sank Prime Energy’s profit margins');
const rule = 'Hide Prime Energy unless business implications';
const video = { ...watch.videos[0], title: drama.title, source: 'Field trips', duration_seconds: 1800 };

test('explicit conditions distinguish the angle of coverage and preserve original sources', () => {
  for (const sentence of [rule, 'Only show me Prime Energy if there is a meaningful business lesson']) {
    const result = selectEdition([drama, analysis], { rules: [sentence], topics: ['business'], publishers: ['Observer'] }, now);
    assert.deepEqual(result.selected.map(s => s.id), ['analysis']);
    assert.match(result.selected[0].reason, /Exception/);
    assert.match(result.omitted[0].reason, /Hide/);
  }
  const assess = evaluator({ rules: [rule, 'Prefer analysis'] });
  assert.equal(assess(video).excluded, true);
  assert.equal(assess({ ...video, title: analysis.title }).priority, 1);
  assert.equal(assess({ ...drama, articles: analysis.articles }).excluded, undefined);
  assert.equal(assess({ ...video, title: 'Prime Energyville' }).excluded, undefined);
  assert.equal(evaluator({ muted: ['business'], rules: [rule] })(analysis).excluded, true);
  const story = edition.stories[0];
  const selected = pickStories([story], { rules: ['Hide publisher Riverside Journal'] });
  assert.deepEqual(selected[0].articles, story.articles);
  assert.equal(pickStories([story], { rules: ['Hide publisher Semafor'] }).length, 0);
});

test('curiosity, opens and comparisons do not train interest or suppress unrelated coverage', () => {
  const pair = [make('1', 'New ocean expedition', 'A', 'science'), make('2', 'Music festival returns', 'Z', 'culture')];
  const signal = { ...make('old', 'Artists change the world', 'Z', 'culture'), publisher: 'Z', updated_at: edition.meta.generated };
  const baseline = pickStories(pair, {}, now);
  for (const patch of [{ opened: true }, { compared: true }, { intent: 'curious', saved: true, opened: true }]) {
    assert.deepEqual(pickStories(pair, { signals: [{ ...signal, ...patch }] }, now), baseline);
  }
  assert.equal(pickStories(pair, { signals: [{ ...signal, worth: 1 }] }, now)[0].id, '2');
  assert.equal(pickStories(pair, { signals: [{ ...signal, worth: -1, saved: true }] }, now)[0].id, '1');
  assert.equal(pickStories(pair, { signals: [{ ...pair[1], intent: 'matters' }] }, now)[0].id, '2');
  assert.equal(pickStories(pair, { signals: [{ ...pair[0], intent: 'skip' }] }, now)[0].id, '2');
});

test('priorities resolve duplicates before prominence and survive the diversity pass', () => {
  const lead = { ...drama, rank: 20 };
  const other = make('second', drama.title, 'Journal');
  const profile = { rules: ['Show less of publisher Observer', 'Prefer publisher Journal'] };
  assert.deepEqual(pickStories([lead, other], profile).map(s => s.id), ['second']);
  assert.equal(pickStories([lead, ...edition.stories], profile).some(s => s.id === lead.id), false);
  assert.deepEqual(pickStories([lead, ...edition.stories], { rules: ['Hide publisher Semafor', rule] }), []);
});

test('monitor keeps a reversal or changed quantity under stable and new IDs, suppresses repeats', () => {
  const old = make('a', 'City council approves new housing development plan');
  const profile = { signals: [{ ...old, intent: 'updates', opened: true }] };
  for (const id of ['a', 'b']) {
    for (const title of [old.title.replace('approves', 'rejects'), old.title + ' for 50 homes', old.title.replace('approves', 'will not approve')]) {
      const next = make(id, title);
      const picks = pickStories([next, { ...next, id: 'z' }], profile);
      assert.equal(picks.length, 1);
      assert.match(picks[0].reason, /Possible update/);
    }
    assert.deepEqual(pickStories([make(id, old.title.toUpperCase() + '!')], profile), []);
  }
});

test('scopes, attention costs, global and local thresholds, and depth use independent evidence', () => {
  assert.equal(evaluator({ rules: ['Hide creator Field trips'] })(video).excluded, true);
  assert.equal(evaluator({ rules: ['Hide publisher Field trips'] })(video).excluded, undefined);
  const assess = evaluator({ rules: ['Hide videos over 20 minutes'] });
  assert.equal(assess(video).excluded, true);
  assert.equal(assess({ ...video, duration_seconds: 1200 }).depth, 'Long watch');
  assert.equal(assess({ ...video, duration_seconds: undefined }).dimensions.seconds, null);
  assert.equal(evaluator({ rules: ['Only show me major developments'] })(analysis).excluded, true);
  assert.equal(evaluator({ rules: ['Only show major developments in business'] })({ ...analysis, outlet_count: 5 }).dimensions.significant, true);
  assert.ok(!evaluator({ rules: ['Only show major developments in science'] })(drama).excluded);
  assert.equal(evaluator({ rules: ['I use GitLab'] })(make('i', 'GitLab changes pricing')).priority, 1);
  assert.equal(evaluator({ rules: ['Follow entity Prime Energy'] })(drama).depth, 'Monitor');
  assert.equal(evaluator({ rules: ['Headlines only for category business'] })(analysis).depth, 'Headline only');
  assert.equal(evaluator({ rules: ['Prefer topic business'] })(analysis).depth, 'Explore in depth');
  assert.equal(evaluator({ rules: ['Prefer practical advice'] })(make('x', 'How to file an appeal')).dimensions.practical, true);
});

test('malformed preferences cannot become blanket filters or imported executable rules', () => {
  for (const input of ['', 'Hide', 'Hide !!!', 'Hide publisher', 'Hide X unless', 'Hide X unless Y unless Z', 'Hide videos over 0 minutes', 'Hide X\nHide Y', {}, 'Prefer ' + 'x'.repeat(181)]) {
    assert.equal(parseRule(input), null, String(input));
  }
  assert.equal(validRules(Array(65).fill(rule)), false);
  assert.equal(validRules(['I live in Montréal', 'I’m learning French']), true);
});

test('a poor use of time changes nearby video ranking while passive plays have zero weight', () => {
  const old = { id: 'video_a', topic: 'business', publisher: video.source, updated_at: edition.meta.generated };
  const next = { ...video, topic: 'business' };
  const feedback = entry => evaluator({ signals: [{ ...old, ...entry }] }, now)(next).priority;
  assert.equal(feedback({ opened: true }), 0);
  assert.equal(feedback({ opened: true, intent: 'curious' }), 0);
  assert.ok(feedback({ worth: -1 }) < 0);
  assert.ok(feedback({ worth: 1 }) > 0);
  assert.equal(feedback({ worth: 1, topic: 'science' }), 0);
  assert.equal(feedback({ worth: 1, updated_at: '2020-01-01' }), 0);
  assert.equal(evaluator({ signals: [{ ...old, worth: 1 }], rules: [rule] }, now)(next).excluded, true);
  const dramaRule = evaluator({ rules: ['Hide influencer drama unless business implications'] });
  assert.equal(dramaRule({ ...video, title: 'YouTuber faces backlash' }).excluded, true);
  assert.ok(!dramaRule({ ...video, title: 'How a YouTuber scandal changed sales' }).excluded);
});

test('a police investigation headline alone is not evidence of long-form journalism', () => {
  const assess = evaluator({ rules: ['Prefer long reads'] });
  assert.equal(assess(make('a', 'Police open investigation into city hall')).dimensions.lasting, false);
  assert.equal(assess(make('b', 'An oral history of city hall')).dimensions.lasting, true);
});
