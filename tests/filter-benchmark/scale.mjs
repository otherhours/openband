import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

export async function measureScale(reader, inputs, validRules, orderRows) {
  // A separate synthetic stress workload. Each of 200 beats has 50 stories.
  // The 100 filtered beats should have exactly two matches per story:
  // the lead publisher and one of the four member-headline rules.
  const rules = [];
  for (let i = 0; i < 100; i++) {
    const beat = 'phrase "District ' + i + '"';
    rules.push('Hide publisher "Journal ' + i + '"',
      'Hide ' + beat + ' AND stories with fewer than 3 outlets',
      'Hide (' + beat + ' AND stories with fewer than 4 outlets) unless stories with fewer than 3 outlets',
      'Hide ' + beat + ' AND stories with at least 4 outlets AND NOT stories with at least 5 outlets',
      'Hide (' + beat + ' OR phrase "Independent review by the neighborhood committee for local government and community planning in District ' +
        i + '") AND stories with at least 5 outlets unless publisher "District Review ' + i + '"');
  }
  assert.ok(validRules(rules) && new Set(rules).size === 500);
  const items = Array.from({length:10_000}, (_, i) => {
    const count = 2 + Math.floor(i / 200) % 4;
    const articles = Array.from({length:count}, (_, j) => ({
      id:'member-' + i + '-' + j, source:'Journal ' + (i % 200 + j), source_id:'outlet-' + (i % 200 + j),
      title:inputs[(i + j * 17) % inputs.length].title + ' · Report ' + i + (j === 1 ? ' from District ' + i % 200 : ''),
    }));
    return {id:'story-' + i, articles, outlet_count:count, title_source:articles[0].source,
      title:articles[0].title, last_published:new Date(1797000000000 - i * 60000).toISOString()};
  });
  await reader.set('filters', rules);
  function run() {
    const start = performance.now();
    const result = orderRows(reader.filterMedia(items), 'date');
    const ms = Math.round(performance.now() - start);
    assert.equal(result.length, items.length);
    for (const [i, row] of result.entries()) {
      const excluded = i % 200 < 100;
      assert.equal(row.item.id, items[i].id);
      assert.equal(row.excluded, excluded);
      assert.equal(row.reasons.length, excluded ? 2 : 0, row.item.id);
    }
    return ms;
  }
  const coldMs = run();
  const warm = [run(), run(), run()].sort((a,b) => a - b);
  return {stories:items.length, rules:rules.length, coldMs, warmMedianMs:warm[1]};
}
