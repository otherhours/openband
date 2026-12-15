// Run against the CI job's disposable Postgres instance to exercise the same
// SQL, privileges and data conversions used by the deployed Edge Function.
import assert from "node:assert/strict";
import postgres from "npm:postgres@3.4.9";
import { publishReader, readerPayload } from "../scripts/release/publish-reader.ts";
import { preferFeature, splitThread } from "../scripts/editorial-maintenance.ts";
import { database, store, withDatabase } from "../supabase/functions/daymark/storage.ts";
import { publish } from "../supabase/functions/daymark/editor.ts";
import {
  editionDecisions,
  followingList,
  recordProgress,
  saveDecisions,
  threadDetails,
  updateThread,
} from "../supabase/functions/daymark/continuity.ts";

const url = Deno.env.get("OPENBAND_TEST_DATABASE_URL");
if (!url) {
  throw Error("Set OPENBAND_TEST_DATABASE_URL to an empty test database.");
}
const admin = postgres(url, { max: 1, prepare: false, connect_timeout: 10 });
try {
  const [check] =
    await admin`select to_regnamespace('daymark') is null as empty`;
  assert.ok(
    check.empty,
    "Use a fresh database. The target already contains an edition schema.",
  );
  const migrations = new URL("../supabase/migrations/", import.meta.url);
  const files = [];
  for await (const entry of Deno.readDir(migrations)) {
    // The separate scheduler migration requires Supabase Vault and pg_cron.
    if (
      entry.name.endsWith(".sql") && !entry.name.includes("morning_refresh")
    ) files.push(entry.name);
  }
  for (const name of files.sort()) {
    await admin.unsafe(await Deno.readTextFile(new URL(name, migrations)));
    if (name === "20261129001000_daymark.sql") {
      await admin`insert into daymark.edition values ('2025-01-01','2025-01-01T12:00:00Z')`;
      await admin`insert into daymark.story (day,position,title,excerpt,credit,topic,image)
        values ('2025-01-01',1,'Archived edition','','','World','')`;
    }
  }
  Deno.env.set("DAYMARK_DATABASE_URL", url);
  await withDatabase(async () => {
    await assert.rejects(() => store.illustratedEdition("news"), { status: 503 });
    await assert.rejects(() => store.publicEdition("news"), { status: 503 });
    await admin`insert into daymark.illustrated_edition (generated, news, watch)
      values ('2025-01-01', '{"private":true}', '{"videos":[{"private":true}]}')`;
    await assert.rejects(() => store.publicEdition("news"), { status: 503 });
    const channel = "UC9h8BDcXwkhZtnqoQJ7PggA";
    const edition = (day: number, id: string, stale = false) => {
      const generated = `2026-12-0${day}T12:00:00Z`;
      const bar = {left: 0, lean_left: 0, center: 2, lean_right: 0, right: 0, unrated: 0};
      const article = { id: "read-" + day, title: "Read", tags: ["Space"], source: "Semafor", source_id: "semafor", url: "https://example.org/news" };
      return readerPayload({
        format: "openband-public-v1",
        meta: { generated, pools: { left: day, center: 1, right: 2 }, bar, top_owners: [], article_count: 2, story_count: 1 },
        stories: [{ id: "s00000000000" + day, title: "Lead", title_source: "BBC News",
          articles: [article, {...article, id: "bbc", source: "BBC News", source_id: "bbc"}],
          rank: 2, skew: 0, bar, outlet_count: 2, article_count: 2, countries: ["US"],
          camp_counts: {center: 2}, owners: [], blindspot: null }],
        reads: [article], newsletters: [], sources: [{ id: "desk", name: "Desk", lean_slug: "center",
          owner: "Desk", country: "US", factuality: "high", article_count: 1, feeds: 1, feeds_ok: 1 }],
      }, {
        channels: [{ id: channel, name: "Uploads" }], stale_channels: stale ? [channel] : [],
        videos: [{ id, channel_id: channel, title: "Upload", tags: ["Prime Energy"], published: generated }],
      });
    };
    const first = edition(1, "initial-id1", true);
    const current = edition(3, "current-id3");
    const outage = edition(4, "seed-video4", true);
    outage.watch.videos.push({ ...current.watch.videos[0], tags: [] });
    assert.throws(() => readerPayload({ ...first.news, reads: [] }, first.watch), /valid reads/);
    assert.throws(() => readerPayload({ ...first.news, paragraphs: ["private"] }, first.watch), /Invalid public/);
    assert.equal(await publishReader(admin, first), true);
    assert.deepEqual(await store.publicEdition("news"), first.news);
    assert.deepEqual(await store.publicEdition("watch"), first.watch);
    assert.deepEqual(await store.illustratedEdition("watch"), first.watch);
    const storyId = "s000000000001";
    const articleId = "read-1";
    await database()`set role daymark_app`;
    assert.equal((await store.illustratedBookmarks()).length, 0);
    assert.deepEqual(await store.saveIllustrated(storyId, true), { saved: true });
    assert.deepEqual(await store.saveIllustrated(articleId, true), { saved: true });
    assert.equal(await publishReader(admin, current), true);
    assert.equal(await publishReader(admin, first), false);
    assert.equal(await publishReader(admin, current), false);
    assert.equal(await publishReader(admin, outage), true);
    assert.deepEqual(await store.illustratedEdition("news"), outage.news);
    assert.deepEqual(await store.publicEdition("news"), outage.news);
    const [privileges] = await admin`SELECT has_table_privilege('daymark_app', 'daymark.public_edition', 'UPDATE') AS writable`;
    assert.equal(privileges.writable, false);
    assert.deepEqual(await store.saveIllustrated(storyId, true), { saved: true });
    const bookmarks = await store.illustratedBookmarks();
    assert.deepEqual(bookmarks.map(b => [b.id, b.kind, b.source]), [
      [articleId, "article", "Semafor"], [storyId, "story", "BBC News"],
    ]);
    assert.equal((await store.illustratedBookmark(storyId)).camp_pools.left, 1);
    await assert.rejects(() => store.saveIllustrated("missing", true), { status: 404 });
    assert.deepEqual(await store.saveIllustrated(storyId, false), { saved: false });
    assert.deepEqual(await store.saveIllustrated(storyId, false), { saved: false });
    await assert.rejects(() => store.illustratedBookmark(storyId), { status: 404 });
    const watch = await store.illustratedEdition("watch") as typeof outage.watch;
    assert.deepEqual(watch.videos.map(video => video.id), ["seed-video4", "current-id3"]);
    assert.deepEqual(watch.videos[1].tags, ["Prime Energy"]);
    assert.equal(watch.videos[0].thumbnail, "https://i.ytimg.com/vi/seed-video4/mqdefault.jpg");
    const [access] = await admin`
      SELECT has_table_privilege('daymark_app', 'daymark.illustrated_edition', 'SELECT') AS can_read,
        has_table_privilege('daymark_app', 'daymark.illustrated_edition', 'UPDATE') AS can_write`;
    assert.ok(access.can_read && !access.can_write);
  });
  await withDatabase(async () => {
    const sql = database();
    // A request holding its only connection must not block another reader.
    await sql.begin(async () => {
      await withDatabase(async () => {
        assert.notEqual(database(), sql);
        await database()`select 1`;
      });
    });
    await sql`set role daymark_app`;
    const settings = await store.preferences();
    assert.ok(settings.feeds.some(feed => feed.name === "BBC News"));
    assert.ok(Array.isArray(settings.following) && Array.isArray(settings.paywalls));
    assert.equal(typeof settings.fewer_deals, "boolean");
    async function seed(title: string, slug: string, day: string, body = "") {
      const [article] = await admin`insert into daymark.article
        (title,url,domain,publisher,topic,excerpt,body,image,published,first_seen,resolved)
        values (${title},${
        "https://report.example/" + slug
      },'report.example','Reporter','Science',
          ${title + "."},${body},'',${day + "T08:00:00+00:00"},${
        day + "T08:00:00+00:00"
      },1) returning id`;
      await admin`insert into daymark.article_feed(feed_id,article_id)
        select id,${article.id} from daymark.feed where name='BBC News'`;
      return Number(article.id);
    }
    const archive = await store.edition("2025-01-01", "2026-09-01");
    assert.equal(archive.edition?.stories[0]?.title, "Archived edition");
    const longRead = await seed(
      "How astronomers read starlight",
      "starlight",
      "2026-08-19",
      "<p>" +
        "Starlight contains information about distant objects and their motion. "
          .repeat(180) +
        "</p>",
    );
    const background = await seed(
      "How the Greenville River Trail bridge connects walking routes",
      "bridge-context",
      "2026-08-24",
    );
    const lead = await seed(
      "Greenville River Trail bridge plan approved",
      "approval",
      "2026-09-01",
    );
    const initialDay = "2026-09-01", laterDay = "2026-09-06";
    const issue = (day: string) =>
      publish(day, new Date(day + "T15:00:00Z"), "UTC");
    const prefer = (apply: boolean) =>
      admin.begin(
        apply ? "" : "read only",
        (tx) => preferFeature(tx, initialDay, String(longRead), apply),
      );
    assert.equal((await prefer(false)).previous_preference, null);
    assert.equal((await prefer(true)).previous_preference, null);
    assert.equal((await prefer(false)).previous_preference, String(longRead));
    assert.equal(await issue(initialDay), "published");
    await assert.rejects(prefer(true), /already published/);
    assert.equal(await issue(initialDay), "existing");
    const first = (await store.edition(initialDay, initialDay)).edition;
    assert.ok(first && first.feature);
    assert.equal(first.feature.id, longRead);
    assert.ok(first.feature.minutes >= 5);
    const root = first.stories[0];
    assert.equal(root.thread_id, root.id);
    assert.equal(root.coverage[0].id, lead);
    assert.ok(root.coverage[0].question);
    assert.equal(root.coverage[0].is_background, false);
    assert.equal(root.coverage[1]?.id, background);
    assert.equal(root.coverage[1]?.is_background, true);
    assert.equal(root.coverage[1]?.role, "Background");
    assert.ok(await updateThread(sql, root.id, root.id, "follow"));
    const decision = {
      day: initialDay,
      section: "edition",
      item_id: root.id,
      value: "Read",
    };
    await saveDecisions(sql, [decision], false);
    await saveDecisions(sql, [{ ...decision, value: "Passed" }], true);
    assert.equal(
      (await editionDecisions(sql, initialDay))[initialDay + "/edition"][
        root.id
      ],
      "Read",
    );
    await assert.rejects(store.recommendations(initialDay,Date.parse(initialDay+"T15:00:00Z"),[]),/Rate the remaining/);
    await store.decide(decision, 1);
    assert.equal((await store.edition(initialDay,initialDay)).edition?.ratings[initialDay + "/edition"][root.id],1);
    assert.equal((await sql`select value from daymark.feedback where article_id=${lead}`)[0]?.value,1);
    await store.decide(decision,0);
    assert.equal((await store.edition(initialDay,initialDay)).edition?.ratings[initialDay + "/edition"][root.id],0);
    assert.equal((await sql`select value from daymark.feedback where article_id=${lead}`)[0]?.value,0);
    await assert.rejects(store.decide({...decision,item_id:-1},1),/Edition item not found/);
    await recordProgress(sql, longRead, {
      position: .52,
      paragraph: 3,
      offset: .4,
      updated_at: "2026-09-01T18:00:00Z",
    });
    await recordProgress(sql, longRead, {
      position: .14,
      paragraph: 1,
      offset: .1,
      updated_at: "2026-09-01T16:00:00Z",
    });
    assert.equal((await followingList(sql)).resume[0]?.position, .52);
    await seed(
      "Greenville River Trail bridge contract awarded",
      "award",
      laterDay,
    );
    assert.equal(await issue(laterDay), "published");
    const later = (await store.edition(laterDay, laterDay)).edition;
    assert.ok(later);
    assert.equal(later.stories[0].thread_id, root.id);
    assert.equal(later.feature, null);
    assert.equal((await followingList(sql)).threads[0]?.unread, true);
    assert.equal(
      (await threadDetails(sql, root.id, initialDay))?.developments.length,
      1,
    );
    assert.equal((await threadDetails(sql, root.id))?.developments.length, 2);
    await updateThread(sql, root.id, later.stories[0].id, "seen");
    assert.equal((await followingList(sql)).threads[0]?.unread, false);
    const pivot = later.stories[0].id;
    const split = (apply: boolean) =>
      admin.begin(
        apply ? "" : "read only",
        (tx) => splitThread(tx, String(root.id), String(pivot), apply),
      );
    assert.equal((await split(false)).original_seen_story, String(root.id));
    assert.equal((await threadDetails(sql, root.id))?.developments.length, 2);
    assert.equal((await split(true)).new_followed, false);
    assert.equal((await threadDetails(sql, root.id))?.seen_story_id, root.id);
    assert.equal((await threadDetails(sql, pivot))?.developments.length, 1);
    assert.equal((await followingList(sql)).threads.length, 1);
    assert.equal(
      (await store.edition(laterDay, laterDay)).edition?.stories[0]?.id,
      pivot,
    );
    await assert.rejects(split(true), /later story/);
    const extra = await seed("A field guide to shell fossils","shell-fossils","2026-08-30");
    const asOf = Date.parse(initialDay+"T15:00:00Z");
    const results = await store.recommendations(initialDay,asOf,[]);
    assert.ok(results.recommendations.some(row => row.id===extra && row.reason));
    assert.ok(!results.recommendations.some(row => [lead,longRead,background].includes(row.id)));
    assert.ok(!(await store.recommendations(initialDay,asOf,[extra])).recommendations.some(row => row.id===extra));
    await store.rate(extra,0,true);
    assert.equal((await store.article(extra))?.rated,true);
    assert.ok(!(await store.recommendations(initialDay,asOf,[])).recommendations.some(row => row.id===extra));
    await store.rate(extra,0);
    assert.equal((await store.article(extra))?.rated,false);
    assert.ok((await store.recommendations(initialDay,asOf,[])).recommendations.some(row => row.id===extra));
    await store.rate(extra,-1);
    assert.ok(!(await store.recommendations(initialDay,asOf,[])).recommendations.some(row => row.id===extra));
    console.log(
      "Verified migrations, legacy edition, publishing, feature, following, decisions and resume as daymark_app.",
    );
  });
} finally {
  await admin.end();
}
