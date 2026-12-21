# Openband

Openband is a daily news and video reader by Otherhours. [Read & Watch](https://openband.pages.dev/) opens a shared edition without signing in. Compare how different publishers cover a story, then follow links to the original reporting. Some publishers require subscriptions.

### Read & Watch

- **Lineup** starts with the same six stories for everyone. Progress, searches and filters apply only to the current browser. Blindspots compares coverage across responding outlets.
- **For you** offers up to six stories. Choose topics or skip setup. Follows, saves, likes, comparisons and opens help rank whole stories. The selection explains each pick and makes room for unfamiliar topics and publishers. Publisher political ratings are excluded from preference signals. Short coverage notes count distinct headlines, countries or shared owners without quoting article bodies.
- **Following** shows a chronological, unfiltered stream of recent headlines from outlets you follow (up to 20 per outlet per edition, deduplicated by title within each outlet). Pick outlets inline or in **Menu → Personalization**, filter by a single outlet, save headlines, or jump to **Compare N outlets** when a headline belongs to a multi-outlet story.
- **Menu → Saved articles** opens the headlines as you saved them, with a search box for saved headlines and outlets. If a later edition contains at least two matching publisher links, expand the changes below the title to compare revised wording and additional outlets. Feed coverage varies, so this is a comparison of two snapshots. Removing the save also removes its comparison.
- **Menu → Sources** lets you search by outlet, owner or country. Use **Feed gaps** to check missing sections and **Shared owners** to see outlets grouped by listed owner. The story comparison also shows publication times, owner records and an **Open in Google News ↗** link to check wider coverage for the headline.
- **Deep reads** and **Newsletter** link to individual articles and issues. **Watch** filters a shared list of creators on the device.

Open **Menu → Personalization** to manage followed or muted topics, follow publishers, review activity, disable learning, reset recommendations or clear the public reader. A reset keeps saves and creator choices. Export and import move data between browsers using an unencrypted JSON file. Import replaces the current public reader data after confirmation.

The [discovery notes](docs/discovery.md) explain how Openband links editions, estimates topics and tests story grouping.

The public app keeps bookmarks, choices, progress and recommendation history in its own IndexedDB database. Recent signals decay with a 30-day half-life and expire after 90 days. Browser storage restrictions fall back to temporary, per-tab state. Clearing site data removes the local collection. People using the same browser profile share it. Publisher links and YouTube media contact their respective services.

### Public content boundary

[Public edition generation](reader/public_edition.py) uses feed descriptions for clustering. Only headlines, publisher links, dates, coverage statistics and selected metadata are shared. The same gather step builds the chronological **Following** stream (`openband-following-v1`), keeping up to 20 link-only headlines per outlet. It skips the private article cache, archive lookups, copied excerpts, newsletter bodies and extractive summaries. The [closed schema](supabase/functions/daymark/public-edition.js) is checked before publishing, again at delivery and in the public browser. A failed refresh leaves the prior public edition in place.

The only public edition routes are exact, query-free `GET /api/public/edition`, `GET /api/public/watch` and `GET /api/public/following`. Sources travel with the news edition. The proxy drops session cookies on all three routes. Owner data, writes and the classic article reader still require authentication. Use `/app?owner=1` for the signed-in illustrated library. Owner bookmarks and settings remain separate.

### Standalone RSS reader (`rss-core/`)

Openband also includes a standalone, local-first RSS reader under [`rss-core/`](rss-core/PRODUCT.md) with no accounts, server database or cross-device sync:

- **Local-first client:** A static Vite + TypeScript UI (Dispatch Folio) parses RSS, Atom and JSON feeds in a Web Worker, sanitizes article HTML with `htmlparser2`, and stores subscriptions, read state, saves and cached items in browser `IndexedDB`. Supports OPML/JSON export and import, client-side dynamic topic chips and keyword filtering, and stateless `#v1.` URL-fragment station sharing with non-destructive preview mode.
- **Stateless edge proxy:** Serves static assets alongside SSRF-hardened `GET /api/feed` and `GET /api/discover` endpoints with conditional `ETag`/`If-None-Match` caching.
- **Deployment options ([rss-core/DEPLOY.md](rss-core/DEPLOY.md)):** Run locally in a hardened, read-only Podman container bound to `127.0.0.1:8788` (`rss-core/run-container.sh`), or deploy as a Cloudflare Worker behind Cloudflare Access.

### Try the sample paper

Open **Menu → About Openband** for the reader guide and a sample of the public lineup. For the historical editions, choose **Historical editions · 2022** there or open `/app?demo=1`. Three historical issues follow the DART mission across September and October 2022. Start on September 27, follow the lead, open the field guide, and use the edition date menu to advance to October 12. The samples load without a Supabase account. Their ratings, bookmarks, follows and reading positions stay in a separate browser-local collection.

For a single offline file, run `npm ci` and `npm run build` and open `dist/Openband-Sample.html`. The CI build artifact includes the same file.

For local development, install Python 3 and the Node dependencies with `npm ci`, then run `npm run dev`. This starts Astro with the local Python feed server. Open `/` for Read & Watch, `/about` for the reader guide, or `/app?demo=1` for the offline sample editions. The first live edition can take a minute to gather feeds. Edit the illustrated interface in `reader/web/`.

Cloudflare Pages serves the web app and proxies same-origin API requests to a Supabase Edge Function. PostgreSQL stores the public payload and owner data in separate tables in the private `daymark` schema. Owner sign-in uses secure HTTP-only cookies. Legacy owner article routes may still retrieve private reader text, including existing snapshots. They are outside the public publishing path.

Existing installations use the original `daymark` service names and `DAYMARK_*` settings. These names also appear in the setup commands below.

## 1. Set up the Supabase project

1. Apply `supabase/migrations/20261129001000_daymark.sql` to the selected project. When joining an
   existing project, use its SQL editor or an authorized migration path and inspect
   the schema first. The migration creates Openband-specific tables, policies and
   the initial list of feeds, interests, and archive publishers. Then apply
   `supabase/migrations/20261129145306_expand_daymark_feed_defaults.sql` to add
   the expanded feed list. Apply `supabase/migrations/20261130094436_reader_preference.sql`
   to enable the shopping-deal preference. The GitHub Actions release job takes over from this baseline. For a standalone installation without that job, apply
   the remaining SQL files in `supabase/migrations/` in timestamp order, then deploy the Edge Function and the Pages build in that order.
   Earlier editions keep their original stories and links. The next newly published edition uses the new selection rules.
2. Enable login and set a generated password for the dedicated `daymark_app`
   database role created by the migration. Use the project's transaction pooler URL with
   that role and TLS for `DAYMARK_DATABASE_URL`. A pooler username ends in
   `.PROJECT_REF`. Store the connection string only in Supabase function secrets.
3. Choose the confirmed Supabase Auth account that may use Openband. The account
   needs email/password sign-in. Set these secrets for the project's Edge Function:

   | Key | Value |
   | --- | --- |
   | `DAYMARK_DATABASE_URL` | TLS-enabled connection string for the Openband role |
   | `DAYMARK_OWNER_EMAIL` | Email of the confirmed user |
   | `DAYMARK_OWNER_USER_ID` | Optional stable Supabase Auth user ID |
   | `DAYMARK_SUPABASE_PUBLISHABLE_KEY` | Project publishable key if the automatic legacy key is unavailable |
   | `DAYMARK_TZ` | IANA timezone, defaults to `America/New_York` |
   | `DAYMARK_PROXY_SECRET` | Generated secret shared with Cloudflare Pages |
   | `DAYMARK_CRON_SECRET` | Separate generated secret used only for the daily refresh |

4. From the project root, deploy `daymark` using the Supabase CLI or the Edge
   Functions dashboard. The CLI uses `supabase functions deploy daymark --project-ref PROJECT_REF`.
   The project config disables the function gateway's legacy JWT check. The function
   verifies the Pages proxy or cron secret and uses Supabase Auth for owner routes.

## 2. Deploy Cloudflare Pages

The Otherhours site uses GitHub Actions to deploy to [openband.pages.dev](https://openband.pages.dev/). The production branch of the Cloudflare Pages project `openband` is `main`. Use Direct Upload for this release path so that GitHub Actions controls when production changes.

### Configure production

1. In the Pages project's production settings, set `SUPABASE_URL` to the project HTTPS URL and `DAYMARK_PROXY_SECRET` to the same secret used by the Edge Function. The preview smoke test works without production secrets in the preview environment.
2. Configure branch protection on `main` in GitHub. Add these secrets to the GitHub Actions **production** environment (if any are unset, the deploy step skips with a notice instead of failing):

   | GitHub secret | Value |
   | --- | --- |
   | `CLOUDFLARE_ACCOUNT_ID` | Account that owns the `openband` Pages project |
   | `CLOUDFLARE_API_TOKEN` | Cloudflare API token with Account → Cloudflare Pages → Edit for that account |
   | `SUPABASE_PROJECT_REF` | Project reference for Openband's existing database and function |
   | `SUPABASE_ACCESS_TOKEN` | Token with permission to read and deploy the project's `daymark` Edge Function |
   | `OPENBAND_MIGRATION_DATABASE_URL` | TLS connection to the project's `postgres` database using a role that owns or can alter the Openband schema and its tables. Use the Supabase direct or pooler URL, percent-encode the password, and include `?sslmode=require` or your supported verification mode. Keep the reader's restricted runtime login in `DAYMARK_DATABASE_URL`. |

### Automated checks and security scanning

CI runs on GitHub Actions:

- **[CI](.github/workflows/ci.yml):** Runs on pull requests, pushes to `main`, and manual dispatch. Covers Deno edge checks/tests/audits and PostgreSQL 17 migration tests (`verify-edge`), Python 3.12 reader tests (`verify-reader`), Pages build/bundle/audit checks (`build-pages`), Playwright reading checks (`verify-reading`), and release script/tooling validation (`verify-release`).
- **[CodeQL](.github/workflows/codeql.yml):** Analyzes JavaScript/TypeScript and GitHub Actions workflows on pull requests, pushes to `main`, and weekly schedules.
- **[Dependency Review](.github/workflows/dependency-review.yml):** Runs on pull requests and fails on `high` severity or above.
- **[OpenSSF Scorecard](.github/workflows/scorecard.yml):** Evaluates repository security posture on branch protection changes, pushes to `main`, weekly schedules, and manual dispatch.

### What a release does

Pull requests and pushes to `main` build the Pages worker and offline sample once, test the resulting bundle in desktop and mobile Chromium, and record the tested bundle's digest, commit and run ID. The PostgreSQL job exercises the real migration SQL and verifies safe retries. These checks run on GitHub-hosted Ubuntu runners.

A push to `main` in `otherhours/openband` runs one serialized `deploy-production` job after the checks pass (when the production secrets above are configured).

1. Verify the accepted artifact, current Git head and provider targets.
2. Upload the bundle to a Cloudflare preview and verify the served files against the build.
3. Apply pending Openband migrations, publish the gathered Read & Watch edition, and deploy the `daymark` Edge Function. Check the signed-out session, both public payloads and owner bookmark denial through the live Pages proxy.
4. Upload the same bundle to the Pages production branch. Check the live assets, release commit and API session at [openband.pages.dev](https://openband.pages.dev/).

The first release checks the existing private schema before recording new migrations in `daymark.release_migration`. Each migration and its checksum commit together. Later releases skip previously applied files and stop if history differs. Other applications in the shared Supabase project keep their own migration history. If a step fails, inspect the failed job and retry it while its commit is still the head of `main`. An already committed database migration stays applied if a later provider step fails.

The production gate is specific to the Otherhours repository and Pages project. For a separate installation, build with `npm ci` and `npm run build`, apply the migrations, deploy the Edge Function, and configure the Pages bindings above. Generate the first edition with `python3 reader/build_static.py --edition-data .ci/reader` (which writes `edition.json`, `watch.json` and `following.json`) and run `deno run --frozen --allow-env --allow-net --allow-read=.ci/reader scripts/release/publish-reader.ts .ci/reader/edition.json .ci/reader/watch.json .ci/reader/following.json` with the database URL and project reference configured. The third argument is optional; omitting it preserves any existing `following` payload. Upload the contents of `dist/` to Pages and visit `/` without a session.

## 3. Schedule the morning edition

Production releases gather publisher feeds, the **Following** stream and YouTube uploads and publish them together in `daymark.public_edition`. The same validated edition updates the owner reader. The public table starts empty and never imports a legacy edition. The application reads the last successful edition if a refresh fails. A scheduled morning publish workflow has not yet been moved to GitHub Actions after the removal of `.gitlab-ci.yml`; run the `build_static.py` and `publish-reader.ts` commands above to publish on demand.

The original paper and its edition history use a separate Supabase morning job.

Set `daymark.config` key `project_url` to the Supabase project HTTPS URL. Store
the same `DAYMARK_CRON_SECRET` value in Supabase Vault as `daymark_cron`, then
apply `supabase/migrations/20261129002000_daymark_morning_refresh.sql`.

The job checks both possible UTC offsets for 6:30 a.m. New York time and sends a
request once on the matching offset. The scheduler sends a time-limited signature
instead of the secret itself. The endpoint skips a date with an existing edition.
Keep the job's timezone consistent with `DAYMARK_TZ` if changing the schedule.

For owner corrections to a thread or a future feature selection, see the [editorial maintenance commands](scripts/README.md).

## Before opening anonymous access

Keep external access controls in place until the first validated publication. Check any previous preview deployments and retained CI artifacts independently. The new developer-only preview artifact uses a link-only edition, but earlier artifacts retain their original access settings. Verify in a signed-out browser that the shared edition loads without owner cookies and `/api/reader/saved` returns 401. If a rollback is needed, restore external access controls first. Never point public reads to an old illustrated snapshot.

## Verification

Run `python3 -m unittest discover -s reader`, `deno test --frozen --allow-env`, `deno check --frozen supabase/functions/daymark/index.ts` and `node --test tests/release/*.mjs`. After `npm run build`, run `node scripts/ci/check-bundle.mjs` and `node scripts/ci/check-reading.mjs` with `OPENBAND_BROWSER_TOOLS` set to the directory containing a Playwright installation. The browser suite covers public personalization, owner login and the sample edition at desktop and phone widths.

For the standalone RSS reader, run `npm run typecheck`, `npm test` and `npm run build` (or `npm run build:all` to also bundle the Node server) inside `rss-core/`.

## License

Openband’s original code is available under the [MIT License](LICENSE). The bundled Geist font carries its [SIL Open Font License](web/fonts/GEIST-LICENSE.txt).
