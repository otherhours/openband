import type postgres from "npm:postgres@3.4.9";
import { isEditionDay } from "./editor_rank.ts";

type Sql = ReturnType<typeof postgres>;
type Tx = postgres.TransactionSql;
type Query = Sql | Tx;
type Source = { id: number; title: string; publisher: string };
export type Appearance = {
  id: number;
  thread_id: number;
  topic: string;
  sources: Source[];
};

// Require a named subject as well as multiple shared terms. Generic headlines
// such as "Council votes to approve new budget" cannot start a cross-day match.
const stop = new Set(
  "a an and as at are be by for from how in into is it its new of on or over the to with who why what when where says said report reports live updates latest news after before amid plans plan vote votes approves approved"
    .split(" "),
);
const genericNames = new Set([
  "city",
  "council",
  "government",
  "officials",
  "researchers",
  "scientists",
  "court",
  "vote",
  "president",
  "police",
  "state",
  "senate",
  "minister",
  "funding",
  "project",
  "budget",
  "national",
  "board",
  "district",
]);
function terms(title: string) {
  return (title.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((w) => !stop.has(w));
}
function entities(title: string) {
  return new Set(
    (title.match(/\b(?:[A-Z][a-z]+|[A-Z]{2,}|[A-Z][a-z]+[A-Z][A-Za-z]*)\b/g) ??
      [])
      .filter((word) =>
        !stop.has(word.toLowerCase()) && !genericNames.has(word.toLowerCase())
      ).map((w) => w.toLowerCase()),
  );
}
type Headline = { id: string | number; title: string };
export function sourceAffinity(first: Headline, other: Headline) {
  if (String(first.id) === String(other.id)) return 2;
  const a = new Set(terms(first.title)), b = new Set(terms(other.title));
  const common = [...a].filter((w) => b.has(w)).length;
  if (common < 2) return 0;
  const names = entities(other.title);
  const commonNames =
    [...entities(first.title)].filter((w) => names.has(w)).length;
  if (!commonNames || (common < 3 && commonNames < 2)) return 0;
  const ratio = common / Math.min(a.size, b.size);
  if (commonNames >= 2 && common >= 3) return Math.max(ratio, 0.6);
  return ratio >= 0.5 ? ratio : 0;
}

// Headlines are the attributed evidence for a development. Count a new action
// only when the coverage adds a milestone that earlier headlines did not report.
const milestones = [
  /\b(?:approv(?:e[ds]?|al)|pass(?:es|ed)|greenlit|ratifi(?:es|ed))\b/i,
  /\b(?:award(?:s|ed)?|signs?|signed|seals?)\b/i,
  /\b(?:launch(?:es|ed)?|lift(?:s|ed)? off|deploy(?:s|ed)?)\b/i,
  /\b(?:open(?:s|ed)?|begin(?:s)?|began|start(?:s|ed)?)\b/i,
  /\b(?:reach(?:es|ed)?|land(?:s|ed)?|arriv(?:es|ed))\b/i,
  /\b(?:reject(?:s|ed)?|veto(?:es|ed)?|cancel(?:s|led|ed)?|block(?:s|ed)?)\b/i,
  /\b(?:delay(?:s|ed)?|postpon(?:es|ed)|suspend(?:s|ed)?)\b/i,
  /\b(?:complet(?:es|ed)|finish(?:es|ed)|clos(?:es|ed)|ends?|ended)\b/i,
  /\b(?:propos(?:es|ed)|announc(?:es|ed)|unveil(?:s|ed)?)\b/i,
  /\b(?:resign(?:s|ed)?|elect(?:s|ed)?|appoint(?:s|ed)?)\b/i,
];
function signals(title: string) {
  // Expectations, anniversaries and questions cannot establish that something happened.
  if (
    /\?|\b(?:could|may|might|would|will|expected to|set to|plans? to|years? later|look back)\b/i
      .test(title)
  ) return [];
  const facts = milestones.flatMap((pattern, index) =>
    pattern.test(title) ? [`action-${index}`] : []
  );
  if (
    /\b(?:confirm(?:s|ed)?|measur(?:es|ed)|finds?|found|shorten(?:s|ed)?|chang(?:es|ed)|reduc(?:es|ed)|increas(?:es|ed)|fell|rose|cuts?|shift(?:s|ed)?)\b/i
      .test(title)
  ) {
    for (
      const m of title.toLowerCase().matchAll(
        /(\d+(?:[,.]\d+)*)[ -]*(%|percent|minutes?|seconds?|hours?|meters?|metres?|kilometers?|kilometres?|miles?|degrees?|tonnes?|megawatts?)(?![a-z])/g,
      )
    ) {
      const unit = m[2].replace(/s$/, "").replace(/metre$/, "meter").replace(
        "percent",
        "%",
      );
      facts.push(`${m[1].replaceAll(",", "")}-${unit}`);
    }
  }
  return facts;
}
export function linkAppearance(today: Appearance, prior: Appearance[]) {
  const eligible = prior.filter((p) => p.topic === today.topic);
  const ranked = new Map<number, number>();
  for (const item of eligible) {
    const score = Math.max(
      0,
      ...today.sources.flatMap((a) =>
        item.sources.map((b) => sourceAffinity(a, b))
      ),
    );
    if (score) {
      ranked.set(
        item.thread_id,
        Math.max(ranked.get(item.thread_id) ?? 0, score),
      );
    }
  }
  const matches = [...ranked].sort((a, b) => b[1] - a[1]);
  const best = matches[0];
  if (!best || (matches[1] && best[1] - matches[1][1] < 0.12)) {
    return { thread_id: today.id, article_id: today.sources[0]?.id ?? null };
  }
  const oldSources = eligible.filter((p) => p.thread_id === best[0]).flatMap(
    (p) => p.sources,
  );
  const reported = new Set(
    oldSources.flatMap((s) => signals(s.title)),
  );
  const next = today.sources.find((s) =>
    !oldSources.some((old) =>
      old.id === s.id || old.title.toLowerCase() === s.title.toLowerCase()
    ) &&
    signals(s.title).some((fact) => !reported.has(fact))
  );
  return { thread_id: best[0], article_id: next?.id ?? null };
}

export async function linkEditionThreads(sql: Tx, day: string) {
  // An operator can split a timeline. Serialize membership reads and writes with that correction.
  await sql`select pg_advisory_xact_lock(hashtext('openband-thread-membership')::bigint)`;
  const entries = await sql<(Appearance & { day: string })[]>`
    select st.id, st.day, st.topic, coalesce(ts.thread_id, st.id) as thread_id,
      json_agg(json_build_object('id', a.id, 'title', a.title, 'publisher', a.publisher) order by sa.position) as sources
    from daymark.story st join daymark.story_article sa on sa.story_id=st.id and not sa.is_background
    join daymark.article a on a.id=sa.article_id left join daymark.thread_story ts on ts.story_id=st.id
    where st.day <= ${day} and st.day >= to_char(${day}::date - 60,'YYYY-MM-DD')
    group by st.id, ts.thread_id order by st.day desc, st.position`;
  const previous = entries.filter((s) => s.day !== day);
  const links = entries.filter((s) => s.day === day).map((story) => ({
    story_id: story.id,
    ...linkAppearance(story, previous),
  }));
  if (links.length) {
    await sql`insert into daymark.thread_story ${
      sql(links)
    } on conflict (story_id) do nothing`;
  }
}

type Development = {
  story_id: number;
  day: string;
  title: string;
  article_id: number;
  publisher: string;
};
export async function threadDetails(sql: Query, id: number, through?: string) {
  const [thread] = await sql<
    {
      id: number;
      title: string;
      following: boolean;
      seen_story_id: number | null;
    }[]
  >`
    select st.id, st.title, f.thread_id is not null as following, f.seen_story_id
    from daymark.story st join daymark.thread_story ts on ts.story_id=st.id and ts.thread_id=st.id
    left join daymark.thread_follow f on f.thread_id=st.id
    where st.id=${id} and (${through ?? null}::text is null or st.day<=${
    through ?? null
  })`;
  if (!thread) return null;
  const developments = await sql<Development[]>`
    select st.id as story_id, st.day, a.title, a.id as article_id, a.publisher
    from daymark.thread_story ts join daymark.story st on st.id=ts.story_id
    join daymark.article a on a.id=ts.article_id
    where ts.thread_id=${id} and (${through ?? null}::text is null or st.day<=${
    through ?? null
  })
    order by st.day desc, st.id desc`;
  return { ...thread, developments };
}

export async function followingList(sql: Query) {
  const [threads, resume] = await Promise.all([
    sql`select f.thread_id as id, root.title, true as following,
          (latest.day,latest.story_id) > (f.seen_day,f.seen_story_id) as unread, row_to_json(latest) as latest
        from daymark.thread_follow f join daymark.story root on root.id=f.thread_id
        join lateral (select st.id as story_id, st.day, a.title, a.id as article_id, a.publisher
          from daymark.thread_story ts join daymark.story st on st.id=ts.story_id join daymark.article a on a.id=ts.article_id
          where ts.thread_id=f.thread_id order by st.day desc, st.id desc limit 1) latest on true
        order by unread desc, latest.day desc, latest.story_id desc`,
    sql`select a.id, a.title, a.publisher, p.position from daymark.reading_position p join daymark.article a on a.id=p.article_id
        where p.position>0 and p.position<1 order by p.updated_at desc, a.id limit 20`,
  ]);
  return { threads, resume };
}

// Pin the cursor to the last actually published development at/before this
// appearance. Visiting an old issue can never mark a later issue as seen.
export async function updateThread(
  sql: Sql,
  id: number,
  story: number,
  action: "follow" | "unfollow" | "seen",
) {
  return await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext('openband-thread-membership')::bigint)`;
    const [reference] = await tx<{ day: string; story_id: number }[]>`
      select st.day, st.id as story_id from daymark.thread_story here
      join daymark.story at_story on at_story.id=here.story_id
      join daymark.thread_story prev on prev.thread_id=here.thread_id and prev.article_id is not null
      join daymark.story st on st.id=prev.story_id and (st.day, st.id) <= (at_story.day, at_story.id)
      where here.thread_id=${id} and here.story_id=${story} order by st.day desc, st.id desc limit 1`;
    if (!reference) return false;
    if (action === "unfollow") {
      await tx`delete from daymark.thread_follow where thread_id=${id}`;
    } else if (action === "seen") {
      await tx`update daymark.thread_follow set seen_day=${reference.day}, seen_story_id=${reference.story_id}
      where thread_id=${id} and (seen_day,seen_story_id)<(${reference.day},${reference.story_id})`;
    } else {
      await tx`insert into daymark.thread_follow(thread_id,seen_day,seen_story_id) values(${id},${reference.day},${reference.story_id})
      on conflict (thread_id) do nothing`;
    }
    return true;
  });
}

export type Progress = {
  position: number;
  paragraph: number | null;
  offset: number | null;
  updated_at: string;
};
export function readProgress(
  data: Record<string, unknown>,
  now = Date.now(),
): Progress | null {
  const unit = (v: unknown): v is number =>
    typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
  const { position, paragraph, offset, updated_at } = data;
  if (
    !unit(position) || typeof updated_at !== "string" ||
    !/^\d{4}-\d\d-\d\dT/.test(updated_at)
  ) return null;
  const time = Date.parse(updated_at);
  if (!Number.isFinite(time) || time > now + 300_000) return null;
  if (paragraph != null || offset != null) {
    if (
      typeof paragraph !== "number" || !Number.isInteger(paragraph) ||
      paragraph < 0 || paragraph > 1_000_000 || !unit(offset)
    ) return null;
    return {
      position,
      paragraph,
      offset,
      updated_at: new Date(time).toISOString(),
    };
  }
  return {
    position,
    paragraph: null,
    offset: null,
    updated_at: new Date(time).toISOString(),
  };
}
export async function recordProgress(sql: Query, id: number, p: Progress) {
  const rows =
    await sql`with target as (select id from daymark.article where id=${id}),
    written as (insert into daymark.reading_position as prev(article_id,position,paragraph,paragraph_offset,updated_at)
    select id,${p.position},${p.paragraph},${p.offset},${p.updated_at} from target
    on conflict(article_id) do update set position=excluded.position,paragraph=excluded.paragraph,
       paragraph_offset=excluded.paragraph_offset,updated_at=excluded.updated_at
       where prev.updated_at < excluded.updated_at returning article_id)
    select id from target`;
  return rows.length > 0;
}

export type Decision = {
  day: string;
  section: string;
  item_id: number;
  value: string;
};
export function readDecision(
  key: unknown,
  rawId: unknown,
  value: unknown,
): Decision | null {
  if (
    typeof key !== "string" ||
    (typeof rawId !== "number" && typeof rawId !== "string") ||
    typeof value !== "string" ||
    !["", "Read", "Saved", "Passed"].includes(value)
  ) return null;
  const parts = key.match(/^(\d{4}-\d{2}-\d{2})\/(edition|for-you)$/);
  if (
    !parts || !isEditionDay(parts[1]) || !/^[1-9]\d*$/.test(String(rawId)) ||
    !Number.isSafeInteger(Number(rawId))
  ) return null;
  return { day: parts[1], section: parts[2], item_id: Number(rawId), value };
}
export async function editionResponses(sql: Query, day: string) {
  const decisions: Record<string, Record<string, string>> = {
    [`${day}/edition`]: {}, [`${day}/for-you`]: {},
  };
  const ratings: Record<string, Record<string, number>> = {
    [`${day}/edition`]: {}, [`${day}/for-you`]: {},
  };
  for (const row of await sql<(Decision & {rating: number | null})[]>
    `select section,item_id,value,rating from daymark.edition_decision where day=${day} and value<>''`) {
    const key = `${day}/${row.section}`;
    decisions[key][row.item_id] = row.value;
    if (row.rating !== null) ratings[key][row.item_id] = row.rating;
  }
  return { decisions, ratings };
}

export async function editionDecisions(sql: Query, day: string) {
  return (await editionResponses(sql, day)).decisions;
}

export async function saveDecisions(
  sql: Query,
  values: Decision[],
  importing: boolean,
) {
  if (!values.length) return 0;
  // Membership checks keep the polymorphic IDs scoped to a published issue.
  const rows = await sql`with incoming as (select * from jsonb_to_recordset(${
    JSON.stringify(values)
  }::text::jsonb)
      as i(day text,section text,item_id bigint,value text))
    insert into daymark.edition_decision(day,section,item_id,value)
    select day,section,item_id,value from incoming i
      where (section='edition' and exists(select from daymark.story s where s.day=i.day and s.id=i.item_id))
         or (section='for-you' and exists(select from daymark.recommendation r where r.day=i.day and r.article_id=i.item_id))
    on conflict(day,section,item_id) ${
    importing ? sql`do nothing` : sql`do update set value=excluded.value`
  }
    returning item_id`;
  return rows.length;
}
