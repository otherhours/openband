import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkBudgets, compare, metrics, snapshot, summarize, validate } from './score.mjs';
import { validRules } from '../../supabase/functions/daymark/filters.js';
import suites from './cases.json' with {type:'json'};

const example = (pair, expected, a, b) => [a,b].map((actual, index) => ({
  id:pair + '/' + index, pair, expected, actual, scenario:'fixture', kind:index ? 'video' : 'article',
}));

test('error denominators stay separate and agreement counts a pair once, even when both are wrong', () => {
  const rows = [...example('both', 'hide', 'keep', 'keep'), ...example('right', 'keep', 'keep', 'keep'),
    ...example('split', 'keep', 'hide', 'keep')];
  assert.deepEqual(metrics(rows), {items:6, shouldHide:2, missed:2, shouldKeep:4, overFiltered:1,
    leakage:1, overFiltering:0.25, pairs:3, consistent:2, consistency:2/3});
  const summary = summarize(rows);
  assert.equal(summary.byKind.video.overFiltered, 0);
  assert.equal(summary.byKind.article.overFiltered, 1);
  assert.equal(summary.byScenario.fixture.consistency, 2/3);
});

test('always hide or always keep cannot pass on pair consistency alone', () => {
  for (const answer of ['keep','hide']) {
    const m = metrics([...example('unwanted', 'hide', answer, answer), ...example('wanted', 'keep', answer, answer)]);
    assert.equal(m.consistency, 1);
    assert.equal(answer === 'keep' ? m.leakage : m.overFiltering, 1);
  }
});

test('a fix in one case cannot mask a regression in another', () => {
  const before = [...example('first', 'hide', 'keep', 'hide'), ...example('second', 'hide', 'hide', 'hide')];
  const after = [...example('first', 'hide', 'hide', 'hide'), ...example('second', 'hide', 'keep', 'hide')];
  assert.deepEqual(metrics(before), metrics(after));
  const baseline = snapshot(suites, before);
  assert.deepEqual(compare(baseline, snapshot(suites, after)), ['missed second/0', 'split second']);
  assert.ok(compare(baseline, snapshot([], before)).length);
  assert.deepEqual(compare(baseline, snapshot(suites, before.map(r => ({...r, actual:r.expected})))), []);
  assert.deepEqual(compare(baseline, snapshot(suites, example('third', 'keep', 'hide', 'hide'))),
    ['overFiltered third/0', 'overFiltered third/1']);
});

test('rules, decisions, paired events, distinct titles and raw metadata are validated before scoring', () => {
  assert.ok(validate(suites, validRules).length >= 500);
  for (const mutate of [
    s => { s.rules = ['Prefer technology']; },
    s => { s.pairs[0][1] = 'ignore'; },
    s => { s.pairs[0][3] = s.pairs[0][2]; },
    s => { s.pairs[0][2] = {title:'A shortcut', tags:['Prime Energy']}; },
    s => { s.pairs[0][0] = s.pairs[1][0]; },
    s => s.pairs[0].pop(),
    s => { s.pairs = s.pairs.filter(p => p[1] === 'keep'); },
  ]) {
    const copy = structuredClone(suites);
    mutate(copy[0]);
    assert.throws(() => validate(copy, validRules));
  }
});

test('absolute quality and scale limits remain active after a baseline change', () => {
  const overall = {shouldHide:300, shouldKeep:300, pairs:300, leakage:0.12, overFiltering:25/300, consistency:275/300};
  const byKind = {article:overall, video:overall, story:overall};
  const scale = {coldMs:30000, warmMedianMs:15000};
  assert.deepEqual(checkBudgets({overall, byKind}, scale), []);
  for (const change of [{leakage:0.13}, {overFiltering:0.09}, {consistency:0.91}, {pairs:10}]) {
    assert.equal(checkBudgets({overall:{...overall,...change}, byKind}, scale).length, 1);
  }
  assert.equal(checkBudgets({overall, byKind}, {...scale, coldMs:30001}).length, 1);
  assert.equal(checkBudgets({overall, byKind:{}}, scale).length, 3);
});
