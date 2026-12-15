// Pipe newsCorpora.csv from the UCI archive into this offline check.
// Use the first six distinct publishers per story and UTC day. Never expose
// reference categories to the reader. Report broad topic agreement only.
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { runInNewContext } from 'node:vm';

const window = {};
runInNewContext(await readFile(new URL('../reader/web/lineup.js', import.meta.url), 'utf8'), { window });
const { topicOf } = window.OpenbandLineup;
const split = process.argv[2] ?? 'development';
if (!['development', 'held-out'].includes(split)) throw Error('Use development or held-out');
const cutoff = Date.parse('2014-06-01T00:00:00Z');
const topics = { b:['business'], e:['culture'], t:['technology', 'science'], m:['science'] };
const scored = new Set(Object.values(topics).flat());
const groups = new Map();
for await (const line of createInterface({ input:process.stdin, crlfDelay:Infinity })) {
  const [, title, , publisher, category, id, , stamp] = line.split('\t');
  if (!topics[category] || !id || !stamp || !Number.isFinite(Number(stamp))) throw Error('Expected newsCorpora.csv');
  if ((Number(stamp) < cutoff) !== (split === 'development')) continue;
  const key = Math.floor(Number(stamp) / 86400000) + '/' + id;
  if (!groups.has(key)) groups.set(key, { category, articles:[] });
  const group = groups.get(key);
  if (group.category !== category) group.mixed = true;
  if (group.articles.length < 6 && !group.articles.some(a => a.source_id === publisher)) {
    group.articles.push({title, source_id:publisher});
  }
}

const measures = { groups:0, assigned:0, agreed:0, secondary:0, secondaryAgreed:0 };
for (const { category, articles, mixed } of groups.values()) {
  if (mixed || articles.length < 2) continue;
  measures.groups++;
  const title = articles[0].title;
  const result = topicOf({title, articles});
  if (!scored.has(result)) continue;
  const matches = topics[category].includes(result);
  measures.assigned++;
  measures.agreed += Number(matches);
  if (result !== topicOf({title})) {
    measures.secondary++;
    measures.secondaryAgreed += Number(matches);
  }
}
if (!measures.groups) throw Error('No multi-outlet groups found');
console.log(JSON.stringify({split, ...measures, agreement:measures.agreed/measures.assigned}));
