# Openband

Openband is a personal daily paper by Otherhours. Read the morning briefing, open the reporting and evidence behind a lead, and follow a story into future editions. Longer features come from a separate four-week pool of full-feed articles. Each dated edition has a finish line.

### Try the sample paper

Choose **Explore sample editions** on the sign-in screen or open `/?demo=1`. Three historical issues follow the DART mission across September and October 2022. Start on September 27, follow the lead, open the field guide, and use the edition date menu to advance to October 12. The samples load without a Supabase account. Their bookmarks, follows and reading positions stay in a separate browser-local collection.

For a single offline file, run `node scripts/build-sample.mjs` and open `dist/Openband-Sample.html`. The CI build artifact includes the same file.

To run the sample locally over HTTP, use `python3 -m http.server 8000 --directory web` and open `http://localhost:8000/?demo=1`.

Cloudflare Pages serves the web app and forwards its same-origin `/api/*` requests.
One Supabase Edge Function handles sign-in, edition publishing, reading, feedback,
bookmarks, and archive lookup. PostgreSQL keeps editions and job status in the
private `daymark` schema. The browser uses secure, HTTP-only sign-in cookies.

The reader opens articles inside Openband. It uses full feed text first and can
load readable text from a public publisher page or an existing public snapshot.
Sources listed for archive lookup are checked as their articles open. If the
reader cannot load the full text, the feed excerpt and alternative coverage
remain available. Fetched reader text is returned privately for that session
without adding a copy to the database.

Existing installations use the original `daymark` service names and `DAYMARK_*` settings. These names also appear in the setup commands below.

## 1. Set up the Supabase project

1. Apply `supabase/migrations/20261129001000_daymark.sql` to the selected project. When joining an
   existing project, use its SQL editor or an authorized migration path and inspect
   the schema first. The migration creates Openband-specific tables, policies and
   the initial list of feeds, interests, and archive publishers. Then apply
   `supabase/migrations/20261129145306_expand_daymark_feed_defaults.sql` to add
   the expanded feed list. Apply `supabase/migrations/20261130094436_reader_preference.sql`
   to enable the shopping-deal preference. For the daily paper release, apply
   `supabase/migrations/20261203010000_editorial.sql` followed by
   `supabase/migrations/20261203020000_continuity.sql`, then deploy the Edge Function and the Pages build in that order.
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
   verifies the Pages proxy or cron secret and authenticates the browser through Supabase Auth.

## 2. Deploy Cloudflare Pages

Import the repository into Cloudflare Pages with the root set to this directory
and the output directory set to `web`, or deploy from here using Wrangler.

```sh
npx wrangler pages project create openband
npx wrangler pages secret put SUPABASE_URL --project-name openband
npx wrangler pages secret put DAYMARK_PROXY_SECRET --project-name openband
npx wrangler pages deploy web --project-name openband
```

Set `SUPABASE_URL` to `https://PROJECT_REF.supabase.co` and set the same
`DAYMARK_PROXY_SECRET` at both providers. Build from the repository root so that
Cloudflare can discover `functions/`. The Pages function handles the API proxy.
Static assets use the regular Pages frontend and stay outside the function route.

For dashboard Direct Upload, run `node scripts/build-pages.mjs` and upload
the **contents of** `dist/`. Its bundled `_worker.js` runs the same API proxy.
Add the two Pages environment variables and redeploy the build to activate them.

Open the assigned `pages.dev` HTTPS URL. Sign in and select **Refresh** to
publish the first edition.

### GitLab checks

The pipeline scans for secrets, runs eight Semgrep rules from the Semgrep Registry, audits dependencies, type-checks the Edge Function, runs the tests and builds the Pages bundle. The build job provides `dist/` for deployment to your own Pages project.

## 3. Schedule the morning edition

Set `daymark.config` key `project_url` to the Supabase project HTTPS URL. Store
the same `DAYMARK_CRON_SECRET` value in Supabase Vault as `daymark_cron`, then
apply `supabase/migrations/20261129002000_daymark_morning_refresh.sql`.

The job checks both possible UTC offsets for 6:30 a.m. New York time and sends a
request once on the matching offset. The scheduler sends a time-limited signature
instead of the secret itself. The endpoint skips a date with an existing edition.
Keep the job's timezone consistent with `DAYMARK_TZ` if changing the schedule.

For owner corrections to a thread or a future feature selection, see the [editorial maintenance commands](scripts/README.md).

## Verification

Run `deno test --allow-env` from the project root. Check the Edge Function with
`deno check supabase/functions/daymark/index.ts`. After provisioning, confirm
sign-in and sign-out, a manual refresh, a Wayback lookup, an earlier edition,
and the first scheduled run against the live project.

## License

Openband’s original code is available under the [MIT License](LICENSE). The bundled Geist font carries its [SIL Open Font License](web/fonts/GEIST-LICENSE.txt). The Semgrep rules are fetched by CI and remain subject to the [Semgrep Rules License](https://semgrep.dev/legal/rules-license/).
