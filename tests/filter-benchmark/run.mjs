import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createLocalReader } from '../../dist/local-reader.js';
import { validRules, orderRows } from '../../dist/filters.js';
import { checkBudgets, compare, snapshot, summarize, validate } from './score.mjs';
import { measureScale } from './scale.mjs';

// Execute the shipped public reader with its temporary, in-memory profile.
globalThis.window = {};
await import('../../dist/illustrated/lineup.js');
const reader = await createLocalReader({sample:true});
const here = path => new URL(path, import.meta.url);
const suites = JSON.parse(readFileSync(here('cases.json'), 'utf8'));
const cases = validate(suites, validRules);
const now = '2026-12-15T12:00:00+00:00';
const projected = JSON.parse(execFileSync('python3', ['-B', fileURLToPath(here('project.py'))], {
  input:JSON.stringify({now, items:cases.map(c => c.input)}), encoding:'utf8',
}));
assert.equal(projected.length, cases.length);
const items = projected.map((raw, index) => {
  const item = raw.video ? reader.videoItem(raw.video, raw.name) : raw;
  assert.equal(item.title, cases[index].input.title);
  assert.equal(Boolean(item.channel_id), cases[index].input.type === 'video');
  assert.equal(item.articles?.length || 1, (cases[index].input.alternatives?.length || 0) + 1);
  return item;
});

async function evaluate() {
  const results = [];
  for (const suite of suites) {
    const indexes = cases.flatMap((row, i) => row.scenario === suite.id ? [i] : []);
    await reader.set('filters', suite.rules);
    const rows = reader.filterMedia(indexes.map(i => items[i]));
    assert.equal(rows.length, indexes.length);
    for (const [pos, row] of rows.entries()) {
      const c = cases[indexes[pos]];
      assert.equal(row.item, items[indexes[pos]]);
      results.push({id:c.id, scenario:c.scenario, pair:c.pair, expected:c.expected,
        actual:row.excluded ? 'hide' : 'keep', kind:row.kind, title:row.item.title,
        rules:c.rules, reasons:row.reasons, labels:[...row.labels], feedLabels:[...row.supplied]});
    }
  }
  return results;
}

// Scope the clock override to this standalone process and the dated cases.
const realClock = Date.now;
let rows;
try {
  Date.now = () => Date.parse(now);
  rows = await evaluate();
} finally {
  Date.now = realClock;
}
const summary = summarize(rows);
const candidate = snapshot(suites, rows);
const output = here('../../.ci/filter-benchmark/');
mkdirSync(output, {recursive:true});
const write = (file, obj) => writeFileSync(new URL(file, output), JSON.stringify(obj, null, 2) + '\n');
write('candidate.json', candidate);
write('decisions.json', rows);
write('summary.json', summary);
const percent = value => value == null ? '—' : (100 * value).toFixed(1) + '%';
const table = data => Object.entries(data).map(([name, m]) => ({
  name, items:m.items, leakage:percent(m.leakage), overFiltering:percent(m.overFiltering),
  ...('pairs' in m ? {consistent:percent(m.consistency), pairs:m.pairs} : {}),
}));
console.table(table({all:summary.overall, ...summary.byScenario}));
console.table(table(summary.byKind));
const scale = await measureScale(reader, items, validRules, orderRows);
console.log('Scale', scale);
write('summary.json', {...summary, scale});
const baseline = JSON.parse(readFileSync(here('baseline.json'), 'utf8'));
const issues = [...compare(baseline, candidate), ...checkBudgets(summary, scale)];
const m = summary.overall;
const report = [
  '# Openband filter benchmark', '',
  'This offline test covers ' + m.items + ' original titles across ' + suites.length +
    ' rule sets. Its rates describe the test set only.', '',
  '- ' + m.missed + ' of ' + m.shouldHide + ' unwanted items slipped through (' + percent(m.leakage) + ').',
  '- ' + m.overFiltered + ' of ' + m.shouldKeep + ' wanted items were hidden (' + percent(m.overFiltering) + ').',
  '- ' + m.consistent + ' of ' + m.pairs + ' pairs agreed (' + percent(m.consistency) + ').', '',
  'Filtering and sorting 10,000 grouped stories with 500 rules took ' + scale.coldMs + ' ms initially and ' +
    scale.warmMedianMs + ' ms with cached classification (median of three runs).', '',
  '## Release checks', '', ...(issues.length ? issues.map(issue => '- ' + issue) : ['No new regressions.']), '',
  '## Results by rule set', '', '| Rule set | Missed | Wrongly hidden | Pairs agreeing | Rules |',
  '| --- | ---: | ---: | ---: | --- |',
  ...suites.map(({id, rules}) => {
    const r = summary.byScenario[id];
    return '| ' + id + ' | ' + r.missed + '/' + r.shouldHide + ' | ' + r.overFiltered + '/' + r.shouldKeep +
      ' | ' + r.consistent + '/' + r.pairs + ' | ' + rules.join(' · ') + ' |';
  }),
  '', '## Results by format', '', '| Format | Items | Missed | Wrongly hidden |', '| --- | ---: | ---: | ---: |',
  ...Object.entries(summary.byKind).map(([name, r]) =>
    '| ' + name + ' | ' + r.items + ' | ' + r.missed + '/' + r.shouldHide + ' | ' + r.overFiltered + '/' + r.shouldKeep + ' |'),
];
for (const suite of suites) {
  const errors = rows.filter(r => r.scenario === suite.id && r.expected !== r.actual);
  if (!errors.length) continue;
  report.push('', '## ' + suite.id, '', ...suite.rules.map(rule => '- ' + rule), '',
    '| Case | Error | Other version | Title |', '| --- | --- | --- | --- |');
  for (const row of errors) report.push('| ' + row.id + ' | ' + (row.expected === 'hide' ? 'Missed' : 'Wrongly hidden') +
    ' | ' + (candidate.split.includes(row.pair) ? 'Correct' : 'Also wrong') + ' | ' + row.title.replaceAll('|', '&#124;') + ' |');
}
writeFileSync(new URL('report.md', output), report.join('\n') + '\n');
if (issues.length) {
  console.error(issues.join('\n'));
  console.error('See .ci/filter-benchmark/decisions.json for expected and observed results.');
  process.exitCode = 1;
} else {
  console.log('No new filter regressions. Full results in .ci/filter-benchmark/.');
}
