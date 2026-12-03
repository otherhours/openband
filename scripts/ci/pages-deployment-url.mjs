import { readFile } from 'node:fs/promises';

export function deploymentUrl(records, environment, commit) {
  if (!['preview', 'production'].includes(environment) || !/^[0-9a-f]{40}$/.test(commit)) {
    throw new Error('Expected preview or production and a full CI_COMMIT_SHA');
  }
  const details = records.trim().split('\n').map(line => JSON.parse(line))
    .filter(record => record.type === 'pages-deploy-detailed');
  if (details.length !== 1) throw new Error('Expected one deployment in the fresh Wrangler output file');
  const [record] = details;
  if (record.version !== 1 || record.pages_project !== 'openband' || record.environment !== environment ||
      record.deployment_trigger?.metadata?.commit_hash !== commit) {
    throw new Error('Wrangler deployment differs from the requested project, commit or environment');
  }
  const url = new URL(record.url);
  // Use the immutable deployment URL even when Wrangler also supplies a branch alias.
  const id = record.deployment_id;
  if (typeof id !== 'string' || !/^[a-f0-9]{8}-/.test(id) ||
      url.protocol !== 'https:' || url.username || url.password || url.port ||
      !/^[a-f0-9]{8}\.openband\.pages\.dev$/.test(url.hostname) ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Wrangler returned an invalid immutable Pages deployment URL');
  }
  return url.origin;
}

if (import.meta.main) {
  const records = await readFile(process.argv[2], 'utf8');
  console.log(deploymentUrl(records, process.argv[3], process.env.CI_COMMIT_SHA));
}
