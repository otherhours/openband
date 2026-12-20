#!/usr/bin/env bash
# GitLab holds the production resource group for this entire sequence.
set -euo pipefail

if [[ ${GITHUB_ACTIONS:-} == true ]]; then
  if [[ ${GITHUB_REPOSITORY:-} != otherhours/openband || ${GITHUB_EVENT_NAME:-} != push ||
        ${GITHUB_REF:-} != refs/heads/main || -z ${GITHUB_SHA:-} || -z ${GITHUB_RUN_ID:-} ]]; then
    echo "Release requires a main push on otherhours/openband in GitHub Actions." >&2
    exit 1
  fi
  CI_COMMIT_SHA="$GITHUB_SHA"
  CI_PIPELINE_ID="$GITHUB_RUN_ID"
elif [[ ${CI_PROJECT_ID:-} != 89640545 || ${CI_PROJECT_PATH:-} != otherhours/openband ||
      ${CI_DEFAULT_BRANCH:-} != main || ${CI_COMMIT_BRANCH:-} != main ||
      ${CI_COMMIT_REF_PROTECTED:-} != true || ${CI_PIPELINE_SOURCE:-} != push ||
      ${CI_ENVIRONMENT_NAME:-} != production || ${CI_JOB_NAME:-} != deploy-production ]]; then
  echo "Release requires the protected Openband main push and production job." >&2
  exit 1
fi
for name in CLOUDFLARE_ACCOUNT_ID CLOUDFLARE_API_TOKEN SUPABASE_PROJECT_REF SUPABASE_ACCESS_TOKEN OPENBAND_MIGRATION_DATABASE_URL; do
  if [[ -z ${!name:-} ]]; then
    echo "Missing production variable: $name" >&2
    exit 1
  fi
done

root=$(git rev-parse --show-toplevel)
cd "$root"
assert_current_head() {
  local remote
  remote=$(git ls-remote --exit-code origin refs/heads/main)
  if [[ $(git rev-parse HEAD) != "$CI_COMMIT_SHA" || ${remote%%[[:space:]]*} != "$CI_COMMIT_SHA" ]]; then
    echo "This pipeline has been superseded on main. The latest main pipeline owns the release." >&2
    exit 1
  fi
}

assert_current_head
node scripts/ci/release-artifact.mjs verify
node scripts/ci/verify-release-target.mjs
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
bash scripts/ci/setup-release-tools.sh "$scratch/bin"
export PATH="$scratch/bin:$PATH"
npm ci --prefix scripts/ci --ignore-scripts --no-audit --no-fund
wrangler="$root/scripts/ci/node_modules/.bin/wrangler"

# Upload the accepted advanced-mode worker from a clean directory. Wrangler
# must not rediscover source functions, rebuild them, or change project bindings.
upload() {
  local branch=$1 record=$2
  (cd "$scratch" && WRANGLER_OUTPUT_FILE_PATH="$record" "$wrangler" pages deploy "$root/dist" \
    --project-name openband --branch "$branch" --commit-hash "$CI_COMMIT_SHA" --no-bundle)
}

assert_current_head
preview_record="$scratch/preview.ndjson"
upload "release-$CI_PIPELINE_ID" "$preview_record"
preview_url=$(node scripts/ci/pages-deployment-url.mjs "$preview_record" preview)
node scripts/ci/verify-deployed.mjs "$preview_url" preview

assert_current_head
deno run --lock=deno.lock --frozen --allow-env --allow-net --allow-read=supabase/migrations scripts/release/migrate.ts --adopt-baseline
deno run --frozen --allow-env --allow-net --allow-read=.ci/reader scripts/release/publish-reader.ts .ci/reader/edition.json .ci/reader/watch.json .ci/reader/following.json
supabase functions deploy daymark --project-ref "$SUPABASE_PROJECT_REF" --use-api
node scripts/ci/verify-deployed.mjs https://openband.pages.dev backend

assert_current_head
node scripts/ci/release-artifact.mjs verify
production_record="$scratch/production.ndjson"
upload main "$production_record"
node scripts/ci/pages-deployment-url.mjs "$production_record" production
node scripts/ci/verify-deployed.mjs https://openband.pages.dev production
