import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

test('Astro resolves the word-only module for config previews', async () => {
  const fromAstro = createRequire(import.meta.resolve('astro/package.json'));
  const wordDiff = await import(pathToFileURL(fromAstro.resolve('diff')));
  assert.deepEqual(Object.keys(wordDiff), ['diffWords']);

  const changes = wordDiff.diffWords('integrations: []', 'integrations: [react()]');
  const additions = changes.filter(change => change.added);
  assert.equal(additions.map(change => change.value).join(''), 'react()');
  assert.ok(additions.every(change => change.count > 0));
  assert.deepEqual(wordDiff.diffWords('', ''), []);
});
