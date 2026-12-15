import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import source from '../reader/web/lineup.js' with { type: 'text' };

const window = {};
runInNewContext(source, { window });
const {topicOf} = window.OpenbandLineup;
const group = (...titles) => ({
  title:titles[0], articles:titles.map((title, id) => ({ title, source_id:'source-' + id })),
});

Deno.test('topic cues recognize specialist beats without losing an existing lead classification', () => {
  for (const [title, expected] of [
    ['New Android smartphone gets a release date', 'technology'],
    ['County reports first measles outbreak in a decade', 'science'],
    ['Retailer forecasts lower quarterly earnings', 'business'],
    ['Guitarist and singer release new single', 'culture'],
    ['Parliament debates a plan for mortgage relief', 'politics'],
    ['Amazon leader defends Indigenous lands', 'general'],
  ]) assert.equal(topicOf({title}), expected);
});

Deno.test('only a majority of distinct headlines from separate outlets can fill an unclassified lead', () => {
  const lead = 'The results are finally in';
  const one = 'Telescope discovers a new planet';
  const two = 'NASA releases its telescope findings';
  assert.equal(topicOf(group(lead, one, two)), 'science');
  assert.equal(topicOf(group(lead, one)), 'general');
  assert.equal(topicOf(group(lead, one, one.toUpperCase() + '!')), 'general');
  assert.equal(topicOf(group(lead, one, two, 'Apple reveals details', 'New software features')), 'general');
  assert.equal(topicOf(group('Apple releases results', one, two)), 'technology');
  const repeated = group(lead, one, two);
  repeated.articles[2].source_id = repeated.articles[1].source_id;
  assert.equal(topicOf(repeated), 'general');
});
