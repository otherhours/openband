import postgres from "npm:postgres@3.4.9";
import { isEditionDay } from "../supabase/functions/daymark/editor_rank.ts";
import {
  type FeatureCandidate,
  featurePick,
} from "../supabase/functions/daymark/feature.ts";

const usage =
  `Usage: editorial-maintenance.ts split-thread THREAD_ID FIRST_MOVED_STORY_ID [--apply]
       editorial-maintenance.ts prefer-feature YYYY-MM-DD ARTICLE_ID [--apply]`;
type Tx = postgres.TransactionSql;
type Member = {
  id: string;
  day: string;
  title: string;
  article_id: string | null;
  lead_id: string | null;
};

export function parseArgs(args: string[]) {
  const [action, target, item, flag] = args;
  const id = (value: string) =>
    /^[1-9]\d{0,18}$/.test(value || "") &&
    BigInt(value) <= 9223372036854775807n;
  if (
    args.length < 3 || args.length > 4 ||
    (flag !== undefined && flag !== "--apply") || !id(item) ||
    !(action === "split-thread"
      ? id(target) && target !== item
      : action === "prefer-feature" && isEditionDay(target))
  ) {
    throw new Error(usage);
  }
  return { action, target, item, apply: flag === "--apply" };
}

// Members arrive in publication order, including appearances with no new development.
export function planSplit(
  members: Member[],
  thread: string,
  pivot: string,
  cursor: string | null,
) {
  const first = members.findIndex((story) => story.id === pivot);
  if (members[0]?.id !== thread || first <= 0) {
    throw new Error(
      "Choose a later story that currently belongs to the specified thread.",
    );
  }
  const moved = members.slice(first);
  const citation = moved[0].article_id || moved[0].lead_id;
  if (!citation) throw new Error("The proposed new root has no cited article.");
  const followsMoved = moved.some((story) => story.id === cursor);
  const retained = members.slice(0, first).filter((story) =>
    story.article_id !== null
  );
  const rewind = followsMoved ? retained.at(-1) : null;
  if (followsMoved && !rewind) {
    throw new Error(
      "The followed thread has no retained development for its read cursor.",
    );
  }
  return { moved, citation, rewind };
}

export async function splitThread(
  tx: Tx,
  root: string,
  pivot: string,
  apply: boolean,
) {
  await tx`select pg_advisory_xact_lock(hashtext('openband-thread-membership')::bigint)`;
  const members = await tx<
    Member[]
  >`select st.id::text, st.day, st.title, ts.article_id::text,
    (select sa.article_id::text from daymark.story_article sa where sa.story_id=st.id and sa.position=1) as lead_id
    from daymark.thread_story ts join daymark.story st on st.id=ts.story_id
    where ts.thread_id=${root} order by st.day, st.id`;
  const [follow] =
    await tx`select seen_story_id::text from daymark.thread_follow where thread_id=${root}`;
  const { moved, citation, rewind } = planSplit(
    members,
    root,
    pivot,
    follow?.seen_story_id ?? null,
  );
  if (apply) {
    await tx`update daymark.thread_story set thread_id=${pivot},
      article_id=case when story_id=${pivot} then ${citation}::bigint else article_id end
      where thread_id=${root} and story_id = any(${
      tx.array(moved.map((story) => story.id), 20)
    }::bigint[])`;
    if (rewind) {
      await tx`update daymark.thread_follow set seen_day=${rewind.day}, seen_story_id=${rewind.id} where thread_id=${root}`;
    }
  }
  return {
    original_thread: root,
    new_thread: pivot,
    moved: moved.map(({ day, id, title }) => ({ day, id, title })),
    original_followed: Boolean(follow),
    new_followed: false,
    original_seen_story: rewind?.id ?? follow?.seen_story_id ?? null,
  };
}

export async function preferFeature(
  tx: Tx,
  day: string,
  article: string,
  apply: boolean,
) {
  // The publisher holds this same lock for the entire immutable edition transaction.
  await tx`select pg_advisory_xact_lock(hashtext('daymark-edition'), hashtext(${day}))`;
  if ((await tx`select 1 from daymark.edition where day=${day}`).length) {
    throw new Error("This edition is already published.");
  }
  const [candidate] = await tx<
    FeatureCandidate[]
  >`select a.id, a.url, a.title, a.excerpt, a.publisher, a.topic, a.body, max(f.following) as following
    from daymark.article a join daymark.article_feed af on af.article_id=a.id join daymark.feed f on f.id=af.feed_id
    where a.id=${article} and a.resolved=1 and f.enabled=1 and length(a.body)>=4000
      and left(a.published,10)::date between ${day}::date - 29 and ${day}::date + 1
      and not exists(select 1 from daymark.feedback r where r.article_id=a.id and r.value=-1)
      and not exists(select 1 from daymark.story_article s where s.article_id=a.id)
      and not exists(select 1 from daymark.edition_feature e where e.article_id=a.id)
      and not exists(select 1 from daymark.recommendation r where r.article_id=a.id)
    group by a.id`;
  const pick = candidate && featurePick([candidate], new Set());
  if (!pick) {
    throw new Error(
      "Choose a new, enabled, full-length feed piece eligible for a feature.",
    );
  }
  const key = `feature:${day}`;
  const [old] = await tx`select value from daymark.config where key=${key}`;
  if (apply) {
    await tx`insert into daymark.config(key,value) values(${key},${article}) on conflict(key) do update set value=excluded.value`;
  }
  return {
    day,
    preferred_article: article,
    publisher: candidate.publisher,
    title: candidate.title,
    reading_minutes: pick.minutes,
    previous_preference: old?.value ?? null,
  };
}

if (import.meta.main) {
  let connection: ReturnType<typeof postgres> | undefined;
  try {
    const command = parseArgs(Deno.args);
    const address = Deno.env.get("OPENBAND_MAINTENANCE_DATABASE_URL");
    if (!address) {
      throw new Error(
        "Set OPENBAND_MAINTENANCE_DATABASE_URL to the intended owner's PostgreSQL connection.",
      );
    }
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      throw new Error("Invalid maintenance database URL.");
    }
    if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname) {
      throw new Error("Use a PostgreSQL database URL.");
    }
    if (!url.searchParams.has("sslmode")) {
      url.searchParams.set("sslmode", "require");
    }
    connection = postgres(url.href, {
      max: 1,
      prepare: false,
      connect_timeout: 8,
    });
    const result = await connection.begin<Record<string, unknown>>(
      command.apply ? "" : "read only",
      (tx) =>
        command.action === "split-thread"
          ? splitThread(tx, command.target, command.item, command.apply)
          : preferFeature(tx, command.target, command.item, command.apply),
    );
    console.log(
      JSON.stringify(
        { mode: command.apply ? "applied" : "preview", ...result },
        null,
        2,
      ),
    );
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Maintenance operation failed.",
    );
    Deno.exitCode = 1;
  } finally {
    await connection?.end();
  }
}
