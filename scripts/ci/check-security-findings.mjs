import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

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

async function targetReport(job, file) {
  const env = process.env;
  const ref = encodeURIComponent(env.CI_MERGE_REQUEST_TARGET_BRANCH_NAME);
  const url = new URL(`${env.CI_API_V4_URL}/projects/${env.CI_MERGE_REQUEST_TARGET_PROJECT_ID}/jobs/artifacts/${ref}/raw/${file}`);
  url.searchParams.set('job', job);
  // Artifact storage can redirect to a signed URL on another host.
  let response = await fetch(url, { headers: { 'JOB-TOKEN': env.CI_JOB_TOKEN }, redirect: 'manual' });
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    const location = new URL(response.headers.get('location'), url);
    assert.equal(location.protocol, 'https:');
    response = await fetch(location);
  }
  assert(response.ok, `Cannot read target ${job} report (HTTP ${response.status})`);
  return response.json();
}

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
  const current = findings(JSON.parse(await readFile(file, 'utf8')), type);
  const target = findings(await targetReport(job, file), type);
  const existing = new Set(target.map(item => item.id));
  console.log(`${job}: ${target.length} target findings, ${current.length} MR findings`);
  for (const item of current) {
    const status = existing.has(item.id) ? 'existing' : accepted.has(item.id) ? 'documented exception' : 'new';
    if (status === 'new') blocked++;
    // Never print evidence, matched source or secret values to CI logs.
    const dependency = item.location?.dependency;
    console.log(status, item.id, item.severity, item.identifiers?.[0]?.name, item.location?.file,
      dependency ? `${dependency.package?.name}@${dependency.version}` : '');
  }
}
if (blocked) throw new Error(`${blocked} new security finding(s). Fix each or document its exception in .gitlab/security-exceptions/${iid}.json.`);
