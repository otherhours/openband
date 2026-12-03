import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';

const mode = process.argv[2];
const commit = process.env.CI_COMMIT_SHA;
const pipeline = process.env.CI_PIPELINE_ID;
if (!['stamp', 'check', 'accept', 'verify'].includes(mode)) {
  throw new Error('Usage: node scripts/ci/release-artifact.mjs stamp|check|accept|verify');
}
if (!/^[0-9a-f]{40}$/.test(commit ?? '') || !/^[1-9]\d*$/.test(pipeline ?? '')) {
  throw new Error('Set CI_COMMIT_SHA and CI_PIPELINE_ID from the current pipeline.');
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => JSON.stringify(value) + '\n';
const readRecord = async path => JSON.parse(await readFile(path, 'utf8'));

async function inventory(directory) {
  const dir = directory ? 'dist/' + directory : 'dist';
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = directory ? directory + '/' + entry.name : entry.name;
    if (entry.isDirectory()) {
      files.push(...await inventory(path));
    } else if (entry.isFile()) {
      files.push({ path, sha256: sha256(await readFile('dist/' + path)) });
    } else {
      throw new Error('Unsupported entry in the Pages bundle: ' + path);
    }
  }
  return files;
}

if (!(await lstat('dist')).isDirectory()) throw new Error('Expected a dist directory.');
if (mode === 'stamp') {
  await mkdir('.ci', { recursive: true });
  // A retried build may already have this commit's marker.
  try {
    await writeFile('dist/release.json', json({ commit }), { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
}
if (!(await lstat('dist/release.json')).isFile()) throw new Error('Expected a regular Pages release marker.');
const marker = await readRecord('dist/release.json');
if (!isDeepStrictEqual(marker, { commit })) throw new Error('The Pages release marker has the wrong commit.');

const files = await inventory('');
files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
const digest = sha256(json(files));
const build = { commit, pipeline, digest, files };
const acceptance = { commit, pipeline, digest };

if (mode === 'stamp') {
  await writeFile('.ci/build.json', json(build));
} else {
  if (!isDeepStrictEqual(await readRecord('.ci/build.json'), build)) {
    throw new Error('The downloaded Pages bundle differs from the build for this commit and pipeline.');
  }
  if (mode === 'accept') {
    await writeFile('.ci/acceptance.json', json(acceptance));
  } else if (mode === 'verify' && !isDeepStrictEqual(await readRecord('.ci/acceptance.json'), acceptance)) {
    throw new Error('Browser acceptance does not match this build.');
  }
}
console.log('Pages ' + mode + ' succeeded for ' + commit + ' (' + files.length + ' files, sha256 ' + digest + ').');
