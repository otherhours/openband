import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyReleaseTarget } from '../../scripts/ci/verify-release-target.mjs';

const ref = 'a'.repeat(20);
const account = '2'.repeat(32);
const direct = `postgresql://owner:example@db.${ref}.supabase.co:5432/postgres?sslmode=require`;
const pool = `postgresql://owner.${ref}:example@aws-1-us-east-1.pooler.supabase.com:5432/postgres?sslmode=verify-full`;
const env = { SUPABASE_PROJECT_REF: ref, OPENBAND_MIGRATION_DATABASE_URL: direct,
  CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: 'example-bearer', SUPABASE_ACCESS_TOKEN: 'example-supabase' };
const project = { name: 'openband', production_branch: 'main', subdomain: 'openband.pages.dev' };
const edgeEndpoint = `https://api.supabase.com/v1/projects/${ref}/functions/daymark`;
const reply = (value = project) => async url => url === edgeEndpoint
  ? Response.json({ slug: 'daymark' })
  : Response.json({ success: true, result: value });
const withBindings = env_vars => ({ ...project, deployment_configs: { production: { env_vars } } });

test('checks both metadata endpoints with TLS and sends each token only to its own provider', async () => {
  for (const dsn of [direct, pool, pool.replace(':5432', ':6543')]) {
    let count = 0;
    await verifyReleaseTarget({ ...env, OPENBAND_MIGRATION_DATABASE_URL: dsn }, async (url, request) => {
      count++;
      assert.equal(request.method, 'GET');
      assert.equal(request.redirect, 'error');
      if (url === edgeEndpoint) {
        assert.equal(request.headers.Authorization, 'Bearer example-supabase');
        return Response.json({ slug: 'daymark', status: 'UNKNOWN', version: 1 });
      }
      assert.equal(url, `https://api.cloudflare.com/client/v4/accounts/${account}/pages/projects/openband`);
      assert.equal(request.headers.Authorization, 'Bearer example-bearer');
      return Response.json({ success: true, result: withBindings({ SUPABASE_URL: { type: 'plain_text', value: `https://${ref}.supabase.co` } }) });
    });
    assert.equal(count, 2);
  }
});

test('rejects project, database, host, TLS and connection parameter mismatches before contacting the provider', async () => {
  for (const dsn of [
    direct.replace(ref, 'b'.repeat(20)), pool.replace(ref, 'b'.repeat(20)),
    pool.replace('pooler.supabase.com', 'pooler.supabase.com.example'),
    direct.replace('/postgres?', '/other?'), direct.replace(':5432', ':6544'),
    direct.replace('?sslmode=require', ''), direct.replace('sslmode=require', 'sslmode=prefer'),
    direct + '&sslmode=disable', direct + '&hostaddr=127.0.0.1', direct + '&ssl=false',
    direct.replace('owner:', 'owner@other.example,'), 'invalid example connection',
  ]) {
    let called = false;
    await assert.rejects(verifyReleaseTarget({ ...env, OPENBAND_MIGRATION_DATABASE_URL: dsn }, () => { called = true; }),
      /OPENBAND_MIGRATION_DATABASE_URL/);
    assert.equal(called, false);
  }
});

test('checks visible production bindings and preserves redacted secret values', async () => {
  await verifyReleaseTarget(env, reply());
  await verifyReleaseTarget(env, reply(withBindings({ SUPABASE_URL: { type: 'secret_text' } })));
  for (const value of [
    {...project, name:'daymark'}, {...project, production_branch:'development'}, {...project, subdomain:'another.pages.dev'},
    withBindings({}), withBindings({ SUPABASE_URL: { type:'plain_text', value:'https://unrelated.supabase.co' } }),
  ]) await assert.rejects(verifyReleaseTarget(env, reply(value)), /Cloudflare/);
});

test('errors never echo credentials, response contents, or upstream transport details', async () => {
  const hidden = 'private-test-sentinel';
  for (const fetcher of [
    async () => { throw new Error(hidden); },
    async () => new Response(hidden, {status: 403}),
    async () => Response.json({ success:false, errors:[{ message:hidden }] }),
    async () => new Response(hidden),
  ]) {
    await assert.rejects(verifyReleaseTarget({ ...env, CLOUDFLARE_API_TOKEN: hidden }, fetcher),
      e => !e.message.includes(hidden) && /Could not verify/.test(e.message));
  }
});

test('Supabase metadata must return the requested function and failures are redacted', async () => {
  await assert.rejects(verifyReleaseTarget({ ...env, SUPABASE_ACCESS_TOKEN: '' }, () => assert.fail('unexpected request')),
    /Set SUPABASE_ACCESS_TOKEN/);
  for (const failure of [
    () => Response.json({slug: 'another-function', name: 'daymark'}),
    () => new Response('private-test-sentinel', {status: 403}),
    () => new Response('private-test-sentinel'),
    () => { throw new Error('private-test-sentinel'); },
  ]) {
    const fetcher = url => url === edgeEndpoint ? failure() : reply()(url);
    await assert.rejects(verifyReleaseTarget(env, fetcher),
      error => /daymark Edge Function/.test(error.message) && !error.message.includes('private-test-sentinel'));
  }
});
