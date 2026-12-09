import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const scans = [
  ['gitlab-advanced-sast', 'sast', 'gl-sast-report.json'],
  ['secret_detection', 'secret_detection', 'gl-secret-detection-report.json'],
  ['dependency-scanning', 'dependency_scanning', 'gl-dependency-scanning-report.json'],
];

function findings(report, type) {
  assert.equal(report.scan?.type, type, `Expected a ${type} report`);
  assert.equal(report.scan.status, 'success', `Incomplete ${type} scan`);
  assert(Array.isArray(report.vulnerabilities), `Missing ${type} findings`);
  for (const item of report.vulnerabilities) {
    assert(typeof item.id === 'string' && item.id.trim(), 'Finding has no identifier');
  }
  return report.vulnerabilities;
}

async function readFindings(type, file) {
  return findings(JSON.parse(await readFile(file, 'utf8')), type);
}

const baselineJob = process.argv[2] === 'baseline';
const defaultBranch = process.env.CI_COMMIT_BRANCH && process.env.CI_COMMIT_BRANCH === process.env.CI_DEFAULT_BRANCH;
if (baselineJob || (defaultBranch && process.env.CI_PIPELINE_SOURCE !== 'merge_request_event')) {
  const baseline = {};
  for (const [job, type, file] of scans) {
    const items = await readFindings(type, file);
    baseline[job] = items.map(item => item.id);
    console.log(`${job}: ${items.length} findings`);
  }
  if (baselineJob) {
    await mkdir('.ci', { recursive: true });
    await writeFile('.ci/security-target.json', JSON.stringify(baseline));
  }
  process.exit(0);
}

const target = JSON.parse(await readFile('.ci/security-target.json', 'utf8'));
const iid = process.env.CI_MERGE_REQUEST_IID;
assert.match(iid ?? '', /^\d+$/, 'Expected a merge request pipeline');
let exceptions = [];
try {
  exceptions = JSON.parse(await readFile(`.gitlab/security-exceptions/${iid}.json`, 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
assert(Array.isArray(exceptions), 'Expected a list of finding exceptions');
const accepted = new Set();
for (const exception of exceptions) {
  for (const key of ['id', 'reason', 'mitigation']) {
    assert(typeof exception[key] === 'string' && exception[key].trim(), `Missing exception ${key}`);
  }
  accepted.add(exception.id);
}

let blocked = 0;
for (const [job, type, file] of scans) {
  const current = await readFindings(type, file);
  assert(Array.isArray(target[job]), `Missing target findings for ${job}`);
  const existing = new Set(target[job]);
  console.log(`${job}: ${existing.size} target findings, ${current.length} MR findings`);
  for (const item of current) {
    const status = existing.has(item.id) ? 'existing' : accepted.has(item.id) ? 'documented exception' : 'new';
    if (status === 'new') blocked++;
    // Never print evidence, matched source or secret values to CI logs.
    const dependency = item.location?.dependency;
    const location = item.location?.start_line ? `${item.location.file}:${item.location.start_line}` : item.location?.file;
    console.log(status, item.id, item.severity, item.identifiers?.[0]?.name, location,
      dependency ? `${dependency.package?.name}@${dependency.version}` : '');
  }
}
if (blocked) throw new Error(`${blocked} new security finding(s). Fix each or document its exception in .gitlab/security-exceptions/${iid}.json.`);
