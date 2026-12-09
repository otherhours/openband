// A read-only check before migrations, function publication, or a Pages upload.
import { pathToFileURL } from 'node:url';

const pagesProject = 'openband';
const safeOptions = new Set(['sslmode', 'application_name', 'connect_timeout']);

export function checkMigrationTarget(raw, ref) {
  if (!/^[a-z0-9]{20}$/.test(ref || '')) throw new Error('Set SUPABASE_PROJECT_REF to the production project reference.');
  const invalid = 'OPENBAND_MIGRATION_DATABASE_URL must identify the configured Supabase project, the postgres database, and an explicit TLS mode.';
  let url;
  let user;
  try {
    url = new URL(raw);
    user = decodeURIComponent(url.username);
    // postgres.js splits the raw authority at its first @ when parsing multiple hosts.
    const authority = raw.split('://')[1].split(/[/?#]/)[0];
    if (authority.split('@').length !== 2) throw new Error();
    decodeURIComponent(url.password);
  } catch {
    throw new Error(invalid);
  }
  const direct = url.hostname === `db.${ref}.supabase.co`;
  const shared = /^aws-\d+-[a-z0-9]+(?:-[a-z0-9]+)+\.pooler\.supabase\.com$/.test(url.hostname)
    && user.endsWith('.' + ref) && user.length > ref.length + 1;
  const modes = url.searchParams.getAll('sslmode');
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !user || !url.password ||
      (!direct && !shared) || (url.port && !['5432', '6543'].includes(url.port)) ||
      url.pathname !== '/postgres' || url.hash ||
      modes.length !== 1 || !['require', 'verify-ca', 'verify-full'].includes(modes[0]) ||
      [...url.searchParams.keys()].some(key => !safeOptions.has(key))) {
    throw new Error(invalid);
  }
}

async function getMetadata(url, token, fetcher) {
  try {
    const response = await fetcher(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (response.ok) return await response.json();
  } catch {
    // Provider responses and errors may contain account data or secret values.
  }
  return null;
}

export async function verifyReleaseTarget(env, fetcher = fetch) {
  const ref = env.SUPABASE_PROJECT_REF;
  checkMigrationTarget(env.OPENBAND_MIGRATION_DATABASE_URL, ref);

  const account = env.CLOUDFLARE_ACCOUNT_ID;
  if (!/^[0-9a-f]{32}$/i.test(account || '')) throw new Error('Set CLOUDFLARE_ACCOUNT_ID to the production account ID.');
  if (!env.CLOUDFLARE_API_TOKEN) throw new Error('Set CLOUDFLARE_API_TOKEN for the production account.');
  if (!env.SUPABASE_ACCESS_TOKEN) throw new Error('Set SUPABASE_ACCESS_TOKEN for the production project.');

  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${account}/pages/projects/${pagesProject}`;
  const data = await getMetadata(endpoint, env.CLOUDFLARE_API_TOKEN, fetcher);
  const result = data?.success === true ? data.result : null;
  if (result?.name !== pagesProject || result.production_branch !== 'main' ||
      result.subdomain !== 'openband.pages.dev') {
    throw new Error('Could not verify the openband Pages production project and main branch in the configured Cloudflare account.');
  }

  // Cloudflare can redact secret bindings. Only compare a value when exposed.
  const bindings = result.deployment_configs?.production?.env_vars;
  if (bindings && !Object.hasOwn(bindings, 'SUPABASE_URL')) {
    throw new Error('Cloudflare production configuration is missing the SUPABASE_URL binding.');
  }
  const binding = bindings?.SUPABASE_URL;
  if (binding && binding.type !== 'secret_text' &&
      (binding.type !== 'plain_text' || ![`https://${ref}.supabase.co`, `https://${ref}.supabase.co/`].includes(binding.value))) {
    throw new Error('The Cloudflare production SUPABASE_URL binding does not match SUPABASE_PROJECT_REF.');
  }

  const fn = await getMetadata(`https://api.supabase.com/v1/projects/${ref}/functions/daymark`,
    env.SUPABASE_ACCESS_TOKEN, fetcher);
  if (fn?.slug !== 'daymark') {
    throw new Error('Could not verify the existing daymark Edge Function in the configured Supabase project.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await verifyReleaseTarget(process.env);
    console.log('Verified the migration target, existing daymark Edge Function, and openband Pages production project.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
