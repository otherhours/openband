import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const deploy = fileURLToPath(new URL('../../scripts/ci/deploy.sh', import.meta.url));
const stages = ['accept', 'target', 'upload-preview', 'check-preview', 'migrate', 'publish-reader', 'edge', 'check-backend',
  'accept', 'upload-production', 'check-production'];

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'openband-deploy-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const path of ['bin', 'scripts/ci/node_modules/.bin', 'dist', 'tmp']) {
    mkdirSync(join(root, path), { recursive: true });
  }
  function stub(path, body) {
    writeFileSync(join(root, path), `#!/bin/sh
set -eu
phase() {
  echo "$1" >> "$LOG"
  if [ "$1" = "$FAIL" ]; then exit 23; fi
}
${body}\n`, { mode: 0o755 });
  }

  stub('bin/git', `
case "$1 $2" in
  "rev-parse --show-toplevel") echo "$ROOT" ;;
  "rev-parse HEAD") echo "$CI_COMMIT_SHA" ;;
  "ls-remote --exit-code")
    head="$CI_COMMIT_SHA"
    if [ -n "$STALE_AFTER" ] && grep -qx "$STALE_AFTER" "$LOG"; then head=stale; fi
    printf '%s\\trefs/heads/main\\n' "$head" ;;
  *) exit 2 ;;
esac`);
  stub('scripts/ci/setup-release-tools.sh', 'mkdir -p "$1"');
  stub('bin/npm', '[ "$1" = ci ]');
  stub('bin/node', `
case "$1" in
  */release-artifact.mjs) [ "$2" = verify ]; phase accept ;;
  */verify-release-target.mjs) phase target ;;
  */pages-deployment-url.mjs) [ -f "$2" ]; echo "https://fixture.invalid" ;;
  */verify-deployed.mjs)
    case "$3" in
      preview) [ "$2" = https://fixture.invalid ] ;;
      backend|production) [ "$2" = https://openband.pages.dev ] ;;
      *) exit 2 ;;
    esac
    phase "check-$3" ;;
  *) echo "Unexpected Node invocation: $1" >&2; exit 2 ;;
esac`);
  stub('scripts/ci/node_modules/.bin/wrangler', `
[ "$PWD" != "$ROOT" ]
[ "$1 $2 $3 $4 $5 $6" = "pages deploy $ROOT/dist --project-name openband --branch" ]
[ "$8 $9 \${10}" = "--commit-hash $CI_COMMIT_SHA --no-bundle" ]
case "$7" in
  "release-$CI_PIPELINE_ID") phase upload-preview ;;
  main) phase upload-production ;;
  *) exit 2 ;;
esac
touch "$WRANGLER_OUTPUT_FILE_PATH"`);
  stub('bin/deno', 'case " $* " in *" scripts/release/migrate.ts "*) phase migrate ;; *" scripts/release/publish-reader.ts "*) phase publish-reader ;; *) exit 2 ;; esac');
  stub('bin/supabase', '[ "$*" = "functions deploy daymark --project-ref fixture --use-api" ]; phase edge');

  const log = join(root, 'events');
  return (overrides = {}) => {
    writeFileSync(log, '');
    const env = {
      PATH: `${root}/bin:/bin:/usr/bin`, TMPDIR: join(root, 'tmp'), ROOT: root, LOG: log,
      FAIL: '', STALE_AFTER: '', CI_PROJECT_ID: '89640545', CI_PROJECT_PATH: 'otherhours/openband',
      CI_DEFAULT_BRANCH: 'main', CI_COMMIT_BRANCH: 'main', CI_PIPELINE_SOURCE: 'push',
      CI_COMMIT_REF_PROTECTED: 'true', CI_ENVIRONMENT_NAME: 'production', CI_JOB_NAME: 'deploy-production',
      CI_PIPELINE_ID: '123', CI_COMMIT_SHA: 'a'.repeat(40), CLOUDFLARE_ACCOUNT_ID: 'fixture',
      CLOUDFLARE_API_TOKEN: 'fixture', SUPABASE_PROJECT_REF: 'fixture', SUPABASE_ACCESS_TOKEN: 'fixture',
      OPENBAND_MIGRATION_DATABASE_URL: 'fixture', ...overrides,
    };
    const run = spawnSync('/bin/bash', [deploy], { cwd: root, env, encoding: 'utf8', timeout: 10_000 });
    if (run.error) throw run.error;
    const events = readFileSync(log, 'utf8').split('\n').filter(Boolean);
    return { status: run.status, stderr: run.stderr, events };
  };
}

test('a migration failure stops the release and a retry verifies the artifact and preview again', t => {
  const run = fixture(t);
  const failed = run({ FAIL: 'migrate' });
  assert.equal(failed.status, 23, failed.stderr);
  assert.deepEqual(failed.events, stages.slice(0, stages.indexOf('migrate') + 1));
  const retry = run();
  assert.equal(retry.status, 0, retry.stderr);
  assert.deepEqual(retry.events, stages);
});

test('acceptance, preview, backend and production check failures propagate', t => {
  const run = fixture(t);
  for (const step of ['accept', 'target', 'check-preview', 'publish-reader', 'edge', 'check-backend', 'upload-production', 'check-production']) {
    const failed = run({ FAIL: step });
    assert.equal(failed.status, 23, failed.stderr);
    assert.deepEqual(failed.events, stages.slice(0, stages.indexOf(step) + 1));
  }
});

test('a superseded release stops before the next provider write', t => {
  const run = fixture(t);
  for (const step of ['check-preview', 'check-backend']) {
    const failed = run({ STALE_AFTER: step });
    assert.match(failed.stderr, /superseded/);
    assert.notEqual(failed.status, 0);
    assert.deepEqual(failed.events, stages.slice(0, stages.indexOf(step) + 1));
  }
});

test('review pipelines and missing credentials stop before any release work', t => {
  const run = fixture(t);
  for (const overrides of [{ CI_PIPELINE_SOURCE: 'merge_request_event' }, { CLOUDFLARE_API_TOKEN: '' }]) {
    const failed = run(overrides);
    assert.notEqual(failed.status, 0);
    assert.deepEqual(failed.events, []);
  }
});
