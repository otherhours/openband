import { AsyncLocalStorage } from "node:async_hooks";
import { editionResponses, saveDecisions, type Decision, type Progress } from "./continuity.ts";
import { feedPreview } from "./reader.ts";
import { rankPicks } from "./recommendations.js";
import { distinctReports, isShoppingDeal, routinePromotion } from "./editor_rank.ts";
import postgres from "npm:postgres@3.4.9";

import { type ArticleInput, cleanExcerpt, timestamp } from "./feeds.ts";

export const TOPICS = [
  "World",
  "U.S.",
  "Politics",
  "Business",
  "Technology",
  "Science",
  "Climate",
  "Culture",
  "Sports",
] as const;

type Sql = ReturnType<typeof postgres>;
type Transaction = postgres.TransactionSql;
type Query = Sql | Transaction;
type Changes = Partial<Record<"enabled" | "following", boolean | number>>;

export type Feed = {
  id: number;
  url: string;
  name: string;
  topic: string;
  priority: number;
  enabled: number;
  following: number;
  etag: string | null;
  modified: string | null;
  last_checked: string | null;
  last_error: string | null;
};

export type Article = {
  id: number;
  url: string;
  publisher: string;
  author?: string | null;
  domain: string;
  title: string;
  excerpt: string;
  image: string;
  topic: string;
  published: string;
  full_text: boolean;
  saved: boolean;
  rating: number;
  rated: boolean;
  paywalled: boolean;
  resolved: number;
  snapshot: string | null;
  archive_provider: string | null;
};

export type JobState = {
  status: string;
  error?: string;
  day?: string;
  edition?: string;
  errors?: readonly unknown[];
  feeds_checked?: number;
  provider?: string;
  url?: string;
};

type Issue = { day: string; created: string };
type Story = {
  id: number;
  day: string;
  position: number;
  thread_id?: number | null;
  title: string;
  excerpt: string;
  credit: string;
  topic: string;
  image: string;
};
type Coverage = Article & { is_background: boolean; story_id: number; role: string | null; question: string | null; contribution: string | null };
type Feature = Article & { minutes: number; reason: string };
type Recommendation = Article & { reason: string; caption: string };
type ArticleDetails = Article & { body: string; position?: number; reading_position?: Progress | null };

export class StorageError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "StorageError";
  }
}

// An Edge worker can serve overlapping requests and suspend between invocations.
// Keep the client local to the request; Supavisor pools the server connections.
const requests = new AsyncLocalStorage<{ connection?: Sql }>();

export function withDatabase<T>(run: () => Promise<T>): Promise<T> {
  const scope: { connection?: Sql } = {};
  return requests.run(scope, async () => {
    try {
      return await run();
    } finally {
      await scope.connection?.end({ timeout: 1 });
    }
  });
}

export function database(): Sql {
  const scope = requests.getStore();
  if (!scope) throw new Error("Missing database request scope.");
  if (scope.connection) return scope.connection;
  const connectionUrl = Deno.env.get("DAYMARK_DATABASE_URL");
  if (!connectionUrl) {
    throw new StorageError(503, "Openband is still being set up.");
  }
  const url = new URL(connectionUrl);
  if (!url.searchParams.has("sslmode")) {
    url.searchParams.set("sslmode", "require");
  }

  // Transaction-mode Supavisor does not preserve prepared statements.
  scope.connection = postgres(url.href, {
    prepare: false,
    max: 1,
    idle_timeout: 5,
    connect_timeout: 8,
    types: {
      int8: {
        to: 20,
        from: [20],
        serialize: (value: number) => String(value),
        parse: Number,
      },
    },
  });
  return scope.connection;
}

function articleFields(sql: Query) {
  return sql`
    a.id, a.url, a.publisher, a.author, a.domain, a.title, a.excerpt, a.image, a.topic, a.published,
    a.body != '' AS full_text,
    b.article_id IS NOT NULL AS saved,
    coalesce(f.value, 0) AS rating, f.article_id IS NOT NULL AS rated,
    EXISTS (
      SELECT 1 FROM daymark.paywall p
      WHERE a.resolved != 0 AND (p.domain = a.domain OR a.domain LIKE '%.' || p.domain)
    ) AS paywalled,
    a.resolved, s.url AS snapshot, s.provider AS archive_provider
  `;
}

function articleJoins(sql: Query) {
  return sql`
    LEFT JOIN daymark.bookmark b ON b.article_id = a.id
    LEFT JOIN daymark.feedback f ON f.article_id = a.id
    LEFT JOIN daymark.snapshot s ON s.article_id = a.id
  `;
}

function bit(value: boolean | number | undefined): number | null {
  return value === undefined ? null : Number(Boolean(value));
}

async function requireArticle(sql: Query, id: number) {
  const [article] = await sql`SELECT id FROM daymark.article WHERE id = ${id}`;
  if (!article) throw new StorageError(404, "Article not found.");
}

async function ingest(
  sql: Transaction,
  feedId: number,
  records: readonly ArticleInput[],
) {
  if (!records.length) return;
  const unique = new Map<string, ArticleInput>();
  for (const record of records) {
    const existing = unique.get(record.url);
    if (!existing) unique.set(record.url, record);
    else if (!existing.body && record.body) {
      unique.set(record.url, { ...existing, body: record.body });
    }
  }
  const rows = [...unique.values()].map((entry) => ({
    url: entry.url,
    publisher: entry.publisher,
    author: entry.author ?? null,
    domain: entry.domain,
    title: entry.title,
    excerpt: entry.excerpt,
    body: entry.body,
    image: entry.image,
    topic: entry.topic,
    published: entry.published,
    first_seen: entry.first_seen,
    resolved: Number(Boolean(entry.resolved)),
  }));
  const articles = await sql<{ id: number }[]>`
    INSERT INTO daymark.article ${sql(rows)}
    ON CONFLICT (url) DO UPDATE SET
      body = CASE WHEN article.body = '' THEN excluded.body ELSE article.body END,
      author = COALESCE(article.author, excluded.author),
      excerpt = CASE WHEN excluded.excerpt != '' THEN excluded.excerpt ELSE article.excerpt END
    RETURNING id
  `;
  const links = articles.map(({ id }) => ({ feed_id: feedId, article_id: id }));
  await sql`
    INSERT INTO daymark.article_feed ${sql(links)}
    ON CONFLICT (feed_id, article_id) DO NOTHING
  `;
}

async function writeRating(sql: Transaction, id: number, value: number, explicit = false) {
  if (value || explicit) {
    await sql`
      INSERT INTO daymark.feedback (article_id, value, rated)
      VALUES (${id}, ${value}, ${timestamp()})
      ON CONFLICT (article_id) DO UPDATE SET value = excluded.value, rated = excluded.rated
    `;
  } else {
    await sql`DELETE FROM daymark.feedback WHERE article_id = ${id}`;
  }
}

export const store = {
  async publicEdition(part: "news" | "watch" | "following"): Promise<unknown> {
    const sql = database();
    const [row] = await sql`SELECT ${sql(part)} AS payload FROM daymark.public_edition WHERE singleton`;
    if (!row || row.payload == null) {
      throw new StorageError(
        503,
        part === "following"
          ? "The following feed is being prepared."
          : "The public edition is being prepared.",
      );
    }
    return row.payload;
  },

  async illustratedEdition(part: "news" | "watch"): Promise<unknown> {
    const sql = database();
    const [row] = await sql`SELECT ${sql(part)} AS payload FROM daymark.illustrated_edition WHERE singleton`;
    if (!row) throw new StorageError(503, "The illustrated edition is being prepared. Try again shortly.");
    return row.payload;
  },

  async illustratedBookmarks() {
    return await database()`
      SELECT id, kind, item->>'title' AS title,
        coalesce(item->>'title_source', item->>'source') AS source
      FROM daymark.illustrated_bookmark ORDER BY saved DESC, id`;
  },

  async illustratedBookmark(id: string) {
    const [row] = await database()`SELECT item FROM daymark.illustrated_bookmark WHERE id = ${id}`;
    if (!row) throw new StorageError(404, "Saved item not found.");
    return row.item;
  },

  async saveIllustrated(id: string, value: boolean) {
    const sql = database();
    if (!value) {
      await sql`DELETE FROM daymark.illustrated_bookmark WHERE id = ${id}`;
      return { saved: false };
    }

    // Only trust items from the published bundle. A repeated save also
    // succeeds after the original edition has rolled over.
    const [found] = await sql`
      WITH candidate AS (
        SELECT CASE WHEN section.kind = 'story' AND e.news->'meta'->'pools' IS NOT NULL
          THEN entry.item || jsonb_build_object('camp_pools', e.news->'meta'->'pools')
          ELSE entry.item END AS item, section.kind
        FROM daymark.illustrated_edition e
        CROSS JOIN (VALUES ('stories', 'story'), ('reads', 'article')) AS section(key, kind)
        CROSS JOIN LATERAL jsonb_array_elements(e.news->section.key) AS entry(item)
        WHERE e.singleton AND entry.item->>'id' = ${id}
        LIMIT 1
      ), inserted AS (
        INSERT INTO daymark.illustrated_bookmark (id, kind, item)
        SELECT ${id}, kind, item FROM candidate
        ON CONFLICT (id) DO NOTHING RETURNING id
      )
      SELECT EXISTS(SELECT FROM candidate) OR
        EXISTS(SELECT FROM daymark.illustrated_bookmark WHERE id = ${id}) AS available`;
    if (!found.available) throw new StorageError(404, "This item is no longer in the published edition.");
    return { saved: true };
  },

  async edition(day: string | undefined, today: string) {
    const sql = database();
    const dates = (await sql<{ day: string }[]>`
      SELECT day FROM daymark.edition ORDER BY day DESC
    `).map(({ day }) => day);
    const requested = day ?? dates[0] ?? today;
    const [issue] = await sql<Issue[]>`
      SELECT day, created FROM daymark.edition WHERE day = ${requested}
    `;
    if (!issue) return { edition: null, dates, today };

    const [stories, coverage, recommendations, [feature]] = await Promise.all([
      sql<Story[]>`
        SELECT st.*, ts.thread_id, b.story_id IS NOT NULL AS saved
        FROM daymark.story st
        LEFT JOIN daymark.thread_story ts ON ts.story_id = st.id
        LEFT JOIN daymark.story_bookmark b ON b.story_id = st.id
        WHERE st.day = ${requested} ORDER BY st.position
      `,
      sql<Coverage[]>`
        SELECT c.story_id, c.role, c.question, c.contribution, c.is_background, ${articleFields(sql)}
        FROM daymark.story AS st
        JOIN daymark.story_article AS c ON c.story_id = st.id
        JOIN daymark.article AS a ON a.id = c.article_id
        ${articleJoins(sql)}
        WHERE st.day = ${requested}
        ORDER BY st.position, c.position
      `,
      sql<Recommendation[]>`
        SELECT ${articleFields(sql)}, r.reason, CASE WHEN a.title ILIKE 'APOD:%' THEN a.body ELSE '' END AS caption
        FROM daymark.recommendation AS r
        JOIN daymark.article AS a ON a.id = r.article_id
        ${articleJoins(sql)}
        WHERE r.day = ${requested}
        ORDER BY r.position
      `,
      sql<Feature[]>`
        SELECT ${articleFields(sql)}, ef.minutes, ef.reason
        FROM daymark.edition_feature ef
        JOIN daymark.article AS a ON a.id = ef.article_id
        ${articleJoins(sql)}
        WHERE ef.day = ${requested}
      `,
    ]);
    const byStory = new Map<number, Omit<Coverage, "story_id">[]>();
    for (const { story_id, ...article } of coverage) {
      const items = byStory.get(story_id) ?? [];
      article.excerpt = cleanExcerpt(article.excerpt, article.title, article.url);
      items.push(article);
      byStory.set(story_id, items);
    }
    return {
      edition: {
        ...issue,
        ...(await editionResponses(sql, requested)),
        stories: stories.map((story) => ({
          ...story,
          excerpt: cleanExcerpt(story.excerpt, story.title, byStory.get(story.id)?.[0]?.url ?? ""),
          coverage: byStory.get(story.id) ?? [],
        })),
        recommendations: recommendations.map(({caption, ...article}) => ({ ...article, excerpt: cleanExcerpt(article.excerpt, article.title, article.url, caption) })),
        feature: (feature ?? null) as Feature | null,
      },
      dates,
      today,
    };
  },

  async decide(decision: Decision, rating?: number) {
    return await database().begin(async (sql) => {
      if (!await saveDecisions(sql, [decision], false)) throw new StorageError(404, "Edition item not found.");
      if (rating === undefined && decision.value) return;
      const [previous] = await sql`
        select rating from daymark.edition_decision where day=${decision.day}
          and section=${decision.section} and item_id=${decision.item_id}`;
      const id = decision.section === "for-you" ? decision.item_id :
        (await sql`select article_id from daymark.story_article where story_id=${decision.item_id} and position=1`)[0]?.article_id;
      if (id == null && rating !== undefined) throw new StorageError(404, "Edition article not found.");
      const storedRating = decision.value ? rating ?? null : null;
      await sql`update daymark.edition_decision set rating=${storedRating} where day=${decision.day}
        and section=${decision.section} and item_id=${decision.item_id}`;
      if (id != null && (storedRating !== null || previous?.rating != null)) {
        await writeRating(sql, id, storedRating ?? 0, storedRating !== null);
      }
    });
  },

  async recommendations(day: string, cutoff: number, excluded: number[]) {
    const sql = database();
    const before = timestamp(new Date(cutoff));
    const since = timestamp(new Date(cutoff - 14 * 86400000));
    const [issue] = await sql<{ finished: boolean }[]>`
      with items(section,item_id) as (
        select 'edition',id from daymark.story where day=${day}
        union all select 'for-you',article_id from daymark.recommendation where day=${day}
      )
      select exists (
        select from items i left join daymark.edition_decision d
          on d.day=e.day and d.section=i.section and d.item_id=i.item_id
        group by i.section having bool_and(d.rating is not null and d.value<>'')
      ) as finished from daymark.edition e where e.day=${day}`;
    if (!issue) throw new StorageError(404, "Edition not found.");
    if (!issue.finished) throw new StorageError(409, "Rate the remaining stories to unlock your picks.");
    const candidates = await sql<(Article & {following:number; follow_name:string|null})[]>`
      with issue_articles as (
        select sa.article_id from daymark.story_article sa join daymark.story st on st.id=sa.story_id where st.day=${day}
        union all select article_id from daymark.edition_feature where day=${day}
        union all select article_id from daymark.recommendation where day=${day}
      ), covered as (
        select a.id,lower(trim(a.title)) as title from issue_articles i join daymark.article a on a.id=i.article_id
      ), pool as (
        select a.id, a.domain, a.published, max(feed.following) as following,
               min(feed.name) filter (where feed.following=1) as follow_name
        from daymark.article a join daymark.article_feed af on af.article_id=a.id
        join daymark.feed feed on feed.id=af.feed_id and feed.enabled=1
        where a.resolved=1 and a.title<>'' and a.published >= ${since} and a.published < ${before}
          and a.id != all(${sql.array(excluded, 20)}::bigint[])
          and not exists(select from covered c where c.id=a.id or c.title=lower(trim(a.title)))
          and not exists(select from daymark.feedback fb where fb.article_id=a.id)
          and not exists(select from daymark.bookmark bm where bm.article_id=a.id)
          and not exists(select from daymark.story_article sa join daymark.story_bookmark b on b.story_id=sa.story_id where sa.article_id=a.id)
          and not exists(select from daymark.reading_position rp where rp.article_id=a.id and rp.position>0)
          and not exists(select from daymark.edition_decision d where d.section='for-you' and d.item_id=a.id and d.value<>'')
          and not exists(select from daymark.story_article sa join daymark.edition_decision d on d.section='edition' and d.item_id=sa.story_id where sa.article_id=a.id and d.value<>'')
        group by a.id
      ), diverse_pool as (
        select *, row_number() over (partition by domain order by published desc, id) as source_slot
        from pool order by source_slot, published desc, id limit 240
      )
      select ${articleFields(sql)}, p.following,p.follow_name from diverse_pool p
      join daymark.article a on a.id=p.id ${articleJoins(sql)} order by a.published desc,a.id`;
    const history = await sql<{id:number; title:string; topic:string; domain:string; publisher:string;
      rating:number; rated:boolean; saved:boolean; position:number; updated_at:Date}[]>`
      with events as (
        select article_id, value as rating, true as rated, false as saved, 0 as position, rated::timestamptz as moment from daymark.feedback
        union all select article_id,0,false,true,0,saved::timestamptz from daymark.bookmark
        union all select sa.article_id,0,false,true,0,b.saved from daymark.story_bookmark b join daymark.story_article sa on sa.story_id=b.story_id and sa.position=1
        union all select article_id,0,false,false,position,updated_at from daymark.reading_position where position>0
      ), latest as (
        select article_id,sum(rating) as rating,bool_or(rated) as rated,bool_or(saved) as saved,max(position) as position,max(moment) as moment
        from events group by article_id order by moment desc, article_id limit 360
      )
      select a.id,a.title,a.topic,a.domain,a.publisher,l.rating::integer,l.rated,l.saved,l.position,l.moment as updated_at
      from latest l join daymark.article a on a.id=l.article_id`;
    const topics = await sql<{topic:string}[]>`select topic from daymark.topic_follow`;
    const [settings] = await sql`select fewer_deals from daymark.reader_preference`;
    const eligible = distinctReports(candidates.filter(a => !routinePromotion(a.title)));
    const picks = rankPicks(eligible, history, {
      topics: topics.map(t => t.topic), fewerDeals: settings?.fewer_deals === true, now: cutoff, limit: 3,
    });
    return { recommendations: picks.map(article => ({ ...article, excerpt: cleanExcerpt(article.excerpt,article.title,article.url) })) };
  },

  async preferences() {
    const sql = database();
    // The request uses one database connection. Read the small settings tables
    // in one round trip and under the same statement snapshot.
    const [settings] = await sql<{
      feeds: Pick<Feed, "id" | "name" | "url" | "topic" | "enabled" | "following" | "last_checked" | "last_error">[]; following: string[]; paywalls: string[]; fewer_deals: boolean;
    }[]>`
      SELECT COALESCE((
        SELECT json_agg(f ORDER BY f.id) FROM (
          SELECT id, name, url, topic, enabled, following, last_checked, last_error
          FROM daymark.feed
        ) f
      ), '[]'::json) AS feeds,
      array_to_json(ARRAY(SELECT topic FROM daymark.topic_follow ORDER BY topic)) AS following,
      array_to_json(ARRAY(SELECT domain FROM daymark.paywall ORDER BY domain)) AS paywalls,
      COALESCE((SELECT fewer_deals FROM daymark.reader_preference LIMIT 1), false) AS fewer_deals
    `;
    return { ...settings, topics: TOPICS };
  },

  saved() {
    const sql = database();
    return sql<Article[]>`
      SELECT ${articleFields(sql)}
      FROM daymark.article AS a
      ${articleJoins(sql)}
      WHERE b.article_id IS NOT NULL
      ORDER BY b.saved DESC, a.id DESC
    `;
  },

  savedStories() {
    return database()`
      SELECT 'story' AS kind, s.id, s.day, s.title, s.topic
      FROM daymark.story_bookmark b JOIN daymark.story s ON s.id = b.story_id
      ORDER BY b.saved DESC, s.id DESC
    `;
  },

  async saveStory(id: number, value: boolean) {
    const sql = database();
    if (value) {
      const [story] = await sql`SELECT id FROM daymark.story WHERE id = ${id}`;
      if (!story) throw new StorageError(404, "Story not found.");
      await sql`INSERT INTO daymark.story_bookmark (story_id) VALUES (${id}) ON CONFLICT DO NOTHING`;
    } else {
      await sql`DELETE FROM daymark.story_bookmark WHERE story_id = ${id}`;
    }
    return { saved: value };
  },

  async article(id: number) {
    const sql = database();
    const [article] = await sql<ArticleDetails[]>`
      SELECT ${articleFields(sql)}, a.body, coalesce(p.position,0) as position,
        case when p.article_id is not null then json_build_object('position',p.position,'paragraph',p.paragraph,
          'offset',p.paragraph_offset,'updated_at',p.updated_at) end as reading_position
      FROM daymark.article AS a
      ${articleJoins(sql)}
      LEFT JOIN daymark.reading_position p ON p.article_id = a.id
      WHERE a.id = ${id}
    `;
    if (!article) throw new StorageError(404, "Article not found.");
    const preview = feedPreview(article.body, article.url);
    return {
      ...article,
      excerpt: cleanExcerpt(article.excerpt, article.title, article.url, article.body),
      preview,
      full_text: article.full_text && !preview,
      shopping_deal: isShoppingDeal(article.title),
    };
  },

  async fewerDeals(value: boolean) {
    await database()`UPDATE daymark.reader_preference SET fewer_deals = ${value} WHERE singleton`;
  },

  async save(id: number, value: boolean) {
    const sql = database();
    return await sql.begin(async (tx) => {
      await requireArticle(tx, id);
      if (value) {
        await tx`
          INSERT INTO daymark.bookmark (article_id, saved) VALUES (${id}, ${timestamp()})
          ON CONFLICT (article_id) DO NOTHING
        `;
      } else {
        await tx`DELETE FROM daymark.bookmark WHERE article_id = ${id}`;
      }
      return { saved: value };
    });
  },

  async rate(id: number, value: number, explicit = false) {
    const sql = database();
    return await sql.begin(async (tx) => {
      await requireArticle(tx, id);
      await writeRating(tx, id, value, explicit);
      return { rating: value, rated: Boolean(value || explicit) };
    });
  },

  async configureFeed(id: number, changes: Changes) {
    const sql = database();
    const enabled = bit(changes.enabled);
    const following = bit(changes.following);
    if (enabled === null && following === null) {
      throw new StorageError(400, "Choose a source setting.");
    }
    const [row] = await sql`
      UPDATE daymark.feed SET enabled = coalesce(${enabled}::smallint, enabled),
        following = coalesce(${following}::smallint, following)
      WHERE id = ${id}
      RETURNING id
    `;
    if (!row) throw new StorageError(404, "Feed not found.");
    const applied: Record<string, number> = {};
    if (enabled !== null) applied.enabled = enabled;
    if (following !== null) applied.following = following;
    return applied;
  },

  async followTopic(topic: string, follow: boolean) {
    const sql = database();
    if (follow) {
      await sql`
        INSERT INTO daymark.topic_follow (topic) VALUES (${topic}) ON CONFLICT (topic) DO NOTHING
      `;
    } else {
      await sql`DELETE FROM daymark.topic_follow WHERE topic = ${topic}`;
    }
    return { ok: true };
  },

  async paywall(domain: string, remove: boolean) {
    const sql = database();
    if (remove) {
      await sql`DELETE FROM daymark.paywall WHERE domain = ${domain}`;
    } else {
      await sql`
        INSERT INTO daymark.paywall (domain) VALUES (${domain}) ON CONFLICT (domain) DO NOTHING
      `;
    }
    return { ok: true };
  },

  async addFeed(
    url: string,
    name: string,
    topic: string,
    records: readonly ArticleInput[],
    etag?: string | null,
    modified?: string | null,
  ) {
    const sql = database();
    return await sql.begin(async (tx) => {
      const priority = ["World", "U.S.", "Politics"].includes(topic) ? 2 : 1;
      const [feed] = await tx<{ id: number }[]>`
        INSERT INTO daymark.feed (url, name, topic, priority, etag, modified, last_checked)
        VALUES (${url}, ${name}, ${topic}, ${priority}, ${etag ?? null}, ${
        modified ?? null
      },
                ${timestamp()})
        ON CONFLICT (url) DO NOTHING
        RETURNING id
      `;
      if (!feed) {
        throw new StorageError(409, "This feed is already in Sources.");
      }
      await ingest(tx, feed.id, records);
      return { name };
    });
  },

  feeds() {
    const sql = database();
    return sql<
      Feed[]
    >`SELECT * FROM daymark.feed WHERE enabled = 1 ORDER BY id`;
  },

  async persistFeed(
    feedId: number,
    records: readonly ArticleInput[] | null,
    checked: string,
    error: string | null,
    etag?: string | null,
    modified?: string | null,
  ) {
    const sql = database();
    await sql.begin(async (tx) => {
      if (error !== null) {
        await tx`UPDATE daymark.feed SET last_checked = ${checked}, last_error = ${error} WHERE id = ${feedId}`;
        return;
      }
      if (records !== null) {
        await ingest(tx, feedId, records);
        await tx`
          UPDATE daymark.feed SET last_checked = ${checked}, last_error = NULL,
            etag = ${etag ?? null}, modified = ${modified ?? null}
          WHERE id = ${feedId}
        `;
        return;
      }
      await tx`
        UPDATE daymark.feed SET last_checked = ${checked}, last_error = NULL,
          etag = coalesce(${etag ?? null}::text, etag), modified = coalesce(${
        modified ?? null
      }::text, modified)
        WHERE id = ${feedId}
      `;
    });
  },

  async claimJob(
    key: string,
    state: JobState,
    leaseSeconds: number,
    reuseArchive = false,
  ): Promise<string | null> {
    const sql = database();
    const now = sql`floor(extract(epoch FROM statement_timestamp()))::bigint`;
    const token = crypto.randomUUID();
    const [claim] = await sql<{ token: string }[]>`
      INSERT INTO daymark.job AS j (key, state, token, expires)
      VALUES (${key}, ${
      JSON.stringify(state)
    }, ${token}, ${now} + ${leaseSeconds})
      ON CONFLICT (key) DO UPDATE
      SET state = excluded.state, token = excluded.token, expires = excluded.expires
      WHERE j.expires <= ${now}
        OR (j.token = '' AND (
          NOT ${reuseArchive}::boolean OR j.state::jsonb ->> 'status' IN ('timeout', 'unavailable')
        ))
      RETURNING token
    `;
    return claim?.token ?? null;
  },

  async job(key: string): Promise<JobState> {
    const sql = database();
    const [row] = await sql<{ state: string }[]>`
      SELECT state FROM daymark.job
      WHERE key = ${key} AND expires > floor(extract(epoch FROM statement_timestamp()))::bigint
    `;
    return row ? JSON.parse(row.state) : { status: "idle" };
  },

  async finishJob(
    key: string,
    token: string,
    state: JobState,
    lifetimeSeconds: number,
    articleId?: number,
  ) {
    const sql = database();
    await sql.begin(async (tx) => {
      const [updated] = await tx`
        UPDATE daymark.job SET state = ${JSON.stringify(state)}, token = '',
          expires = floor(extract(epoch FROM statement_timestamp()))::bigint + ${lifetimeSeconds}
        WHERE key = ${key} AND token = ${token}
        RETURNING key
      `;
      if (
        updated && articleId !== undefined && state.status === "found" &&
        state.url && state.provider
      ) {
        await tx`
          INSERT INTO daymark.snapshot (article_id, url, provider, checked)
          VALUES (${articleId}, ${state.url}, ${state.provider}, ${timestamp()})
          ON CONFLICT (article_id) DO UPDATE SET url = excluded.url, provider = excluded.provider,
            checked = excluded.checked
        `;
      }
    });
  },
};
