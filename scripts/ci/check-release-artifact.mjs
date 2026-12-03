import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = await mkdtemp(join(tmpdir(), 'openband-acceptance-'));
const script = fileURLToPath(new URL('release-artifact.mjs', import.meta.url));
const env = { ...process.env, CI_COMMIT_SHA: 'a'.repeat(40), CI_PIPELINE_ID: '123' };
function run(mode, success = true, options = {}) {
  const result = spawnSync(process.execPath, [script, mode], {
    cwd: directory, env: { ...env, ...options }, encoding: 'utf8',
  });
  if (result.error) throw result.error;
  if (success) assert.equal(result.status, 0, result.stderr);
  else assert.notEqual(result.status, 0, 'Unexpected acceptance in ' + mode);
}

try {
  const dist = join(directory, 'dist');
  const asset = join(dist, 'media', 'art.webp');
  const extra = join(dist, 'unexpected.js');
  await mkdir(join(dist, 'media'), { recursive: true });
  await writeFile(join(dist, 'index.html'), '<h1>Openband</h1>');
  await writeFile(asset, 'original');
  run('stamp');
  const manifest = join(directory, '.ci', 'build.json');
  const first = await readFile(manifest, 'utf8');
  run('stamp');
  assert.equal(await readFile(manifest, 'utf8'), first);
  run('check');
  run('verify', false);
  run('accept');
  run('verify');
  run('verify', false, { CI_PIPELINE_ID: '124' });
  run('verify', false, { CI_COMMIT_SHA: 'b'.repeat(40) });

  await writeFile(asset, 'changed');
  run('accept', false);
  run('verify', false);
  await unlink(asset);
  run('verify', false);
  await writeFile(asset, 'original');
  await writeFile(extra, 'unexpected');
  run('verify', false);
  await unlink(extra);
  run('verify');

  const receipt = join(directory, '.ci', 'acceptance.json');
  const forged = JSON.parse(await readFile(receipt, 'utf8'));
  forged.digest = '0'.repeat(64);
  await writeFile(receipt, JSON.stringify(forged));
  run('verify', false);
  console.log('Verified build acceptance and rejection of changed, missing, added and unaccepted artifacts.');
} finally {
  await rm(directory, { recursive: true, force: true });
}
