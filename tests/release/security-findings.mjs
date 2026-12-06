import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const gate = fileURLToPath(new URL('../../scripts/ci/check-security-findings.mjs', import.meta.url));
const reports = [
  ['sast', 'gl-sast-report.json'],
  ['secret_detection', 'gl-secret-detection-report.json'],
  ['dependency_scanning', 'gl-dependency-scanning-report.json'],
];
const existing = { id: 'existing', severity: 'High' };
const introduced = { id: 'introduced', severity: 'Low' };

test('compares individual findings and limits exceptions to the documented ID and MR', async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), 'openband-findings-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const report = (type, vulnerabilities) => ({ scan: { type, status: 'success' }, vulnerabilities });
  for (const [type, file] of reports) {
    await writeFile(join(cwd, file), JSON.stringify(report(type, [existing])));
  }
  const check = (...args) => execFileSync(process.execPath, [gate, ...args], {
    cwd, stdio: 'pipe', env: { CI_MERGE_REQUEST_IID: '17' },
  });
  assert.throws(check, /ENOENT/);
  check('baseline');
  check();
  const [type, file] = reports[2];
  await writeFile(join(cwd, file), JSON.stringify(report(type, [introduced])));
  assert.throws(check, /1 new security finding/);
  const dir = join(cwd, '.gitlab/security-exceptions');
  await mkdir(dir, { recursive: true });
  const exception = { id: introduced.id, reason: 'Scoped risk acceptance', mitigation: 'Remove before release' };
  await writeFile(join(dir, '16.json'), JSON.stringify([exception]));
  assert.throws(check, /1 new security finding/);
  await writeFile(join(dir, '17.json'), JSON.stringify([{ ...exception, mitigation: ' ' }]));
  assert.throws(check, /Missing exception mitigation/);
  await writeFile(join(dir, '17.json'), JSON.stringify([exception]));
  check();
  await writeFile(join(cwd, file), JSON.stringify({ ...report(type, []), scan: { type, status: 'failure' } }));
  assert.throws(check, /Incomplete dependency_scanning scan/);
  await rm(join(cwd, 'gl-sast-report.json'));
  assert.throws(check, /ENOENT/);
});
