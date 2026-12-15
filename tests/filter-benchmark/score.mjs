import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const text = value => typeof value === 'string' && value.trim().length > 0;
const key = value => text(value) && /^[a-z0-9-]+$/.test(value);

export function validate(suites, validRules) {
  const scenarios = new Set(), pairs = new Set(), titles = new Set();
  const items = [];
  for (const { id, media, rules, pairs: examples } of suites) {
    assert.ok(key(id) && !scenarios.has(id), 'Invalid or duplicate scenario ' + id);
    scenarios.add(id);
    assert.ok(Array.isArray(media) && media.length === 2 && media.every(m => ['news', 'video'].includes(m)), id);
    assert.ok(validRules(rules) && rules.length && new Set(rules).size === rules.length, 'Invalid rules in ' + id);
    for (const expected of ['hide', 'keep']) {
      assert.ok(examples.filter(row => row[1] === expected).length >= 8, id + ' needs eight pairs for ' + expected);
    }
    for (const [event, expected, ...inputs] of examples) {
      const pair = id + '/' + event;
      assert.ok(key(event) && !pairs.has(pair), 'Invalid or duplicate event ' + pair);
      pairs.add(pair);
      assert.ok(['hide', 'keep'].includes(expected) && inputs.length === 2, pair);
      for (const [side, raw] of inputs.entries()) {
        const input = typeof raw === 'string' ? {title: raw} : raw;
        const fields = ['title', 'description', 'source', 'hours', media[side] === 'video' ? 'duration' : 'alternatives'];
        assert.ok(Object.keys(input).every(field => fields.includes(field)), 'Unexpected input field in ' + pair);
        for (const field of ['title', 'description', 'source']) if (field in input) assert.ok(text(input[field]), pair);
        if ('hours' in input) assert.ok(Number.isFinite(input.hours) && input.hours >= 0, pair);
        if ('duration' in input) assert.ok(Number.isInteger(input.duration) && input.duration >= 0, pair);
        if ('alternatives' in input) {
          const alts = input.alternatives;
          assert.ok(Array.isArray(alts) && alts.length && alts.every(text) && new Set([input.title, ...alts]).size === alts.length + 1, pair);
        }
        const title = input.title.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
        assert.ok(title && !titles.has(title), 'Duplicate or empty title in ' + pair);
        titles.add(title);
        items.push({ id: pair + '/' + (side ? 'b' : 'a'), pair, scenario:id, expected, rules,
          input: {type:media[side], ...input} });
      }
    }
  }
  assert.ok(titles.size >= 500, 'Expected at least 500 distinct titles');
  return items;
}

// Count mistakes against the relevant labeled population. Agreement is
// scored once per event, including when both versions make the same mistake.
export function metrics(rows) {
  const counts = {items:rows.length, shouldHide:0, missed:0, shouldKeep:0, overFiltered:0};
  const events = new Map();
  for (const {pair, expected, actual} of rows) {
    if (expected === 'hide') {
      counts.shouldHide++;
      if (actual !== expected) counts.missed++;
    } else {
      counts.shouldKeep++;
      if (actual !== expected) counts.overFiltered++;
    }
    if (!events.has(pair)) events.set(pair, []);
    events.get(pair).push(actual);
  }
  const complete = [...events.values()].filter(group => group.length === 2);
  const consistent = complete.filter(([a,b]) => a === b).length;
  const rate = (count, total) => total ? count / total : null;
  return {...counts, leakage:rate(counts.missed, counts.shouldHide),
    overFiltering:rate(counts.overFiltered, counts.shouldKeep),
    pairs:complete.length, consistent, consistency:rate(consistent, complete.length)};
}

export function summarize(rows) {
  const by = property => Object.fromEntries([...new Set(rows.map(r => r[property]))].map(value =>
    [value, metrics(rows.filter(r => r[property] === value))]));
  // Most pairs cross formats. Counting only within-format pairs in this
  // breakdown would make agreement look artificially high.
  const byKind = by('kind');
  for (const slice of Object.values(byKind)) {
    delete slice.consistent;
    delete slice.consistency;
    delete slice.pairs;
  }
  return {overall:metrics(rows), byScenario:by('scenario'), byKind};
}

export function snapshot(suites, rows) {
  const decisions = new Map(), split = [], missed = [], overFiltered = [];
  for (const {id, pair, expected, actual} of rows) {
    if (actual !== expected) (expected === 'hide' ? missed : overFiltered).push(id);
    if (decisions.has(pair) && decisions.get(pair) !== actual) split.push(pair);
    decisions.set(pair, actual);
  }
  return {corpus:createHash('sha256').update(JSON.stringify(suites)).digest('hex'),
    missed:missed.sort(), overFiltered:overFiltered.sort(), split:split.sort()};
}

export function compare(reference, result) {
  const issues = [];
  if (reference.corpus !== result.corpus) issues.push('Corpus changed. Review expectations and the candidate baseline.');
  for (const type of ['missed', 'overFiltered', 'split']) {
    const known = new Set(reference[type]);
    for (const id of result[type]) if (!known.has(id)) issues.push(type + ' ' + id);
  }
  return issues;
}

// Guard the aggregate even if a future change regenerates the baseline.
// The initial reviewed corpus missed 36 of 300 and wrongly hid 25 of 300.
export function checkBudgets({overall, byKind}, scale) {
  const issues = [];
  if (overall.shouldHide < 250 || overall.shouldKeep < 250 || overall.pairs < 250) issues.push('Insufficient paired coverage');
  if (overall.leakage > 36 / 300) issues.push('Leakage above baseline');
  if (overall.overFiltering > 25 / 300) issues.push('Over-filtering above baseline');
  if (overall.consistency < 275 / 300) issues.push('Consistency below baseline');
  for (const kind of ['article', 'story', 'video']) {
    if (!(byKind[kind]?.shouldHide >= 10 && byKind[kind]?.shouldKeep >= 10)) issues.push('Insufficient coverage for ' + kind);
  }
  // Generous failure limits for shared CI runners, separate from quality.
  if (scale.coldMs > 30000 || scale.warmMedianMs > 15000) issues.push('Scale run exceeded the CI time budget');
  return issues;
}
