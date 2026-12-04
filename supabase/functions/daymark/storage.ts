import { AsyncLocalStorage } from "node:async_hooks";
import { editionDecisions, type Progress } from "./continuity.ts";
import { feedPreview } from "./reader.ts";
import { isShoppingDeal } from "./editor_rank.ts";
import postgres from "npm:postgres@3.4.9";

import { type ArticleInput, timestamp } from "./feeds.ts";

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
type Recommendation = Article & { reason: string };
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
    coalesce(f.value, 0) AS rating,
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
      author = COALESCE(article.author, excluded.author)
    RETURNING id
  `;
  const links = articles.map(({ id }) => ({ feed_id: feedId, article_id: id }));
  await sql`
    INSERT INTO daymark.article_feed ${sql(links)}
    ON CONFLICT (feed_id, article_id) DO NOTHING
  `;
}

export const store = {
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
        SELECT st.*, ts.thread_id FROM daymark.story st LEFT JOIN daymark.thread_story ts ON ts.story_id = st.id WHERE st.day = ${requested} ORDER BY st.position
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
        SELECT ${articleFields(sql)}, r.reason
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
      items.push(article);
      byStory.set(story_id, items);
    }
    return {
      edition: {
        ...issue,
        decisions: await editionDecisions(sql, requested),
        stories: stories.map((story) => ({
          ...story,
          coverage: byStory.get(story.id) ?? [],
        })),
        recommendations: [...recommendations],
        feature: (feature ?? null) as Feature | null,
      },
      dates,
      today,
    };
  },

  async preferences() {
    const sql = database();
    const [feeds, topics, paywalls, [preference]] = await Promise.all([
      sql`
        SELECT id, name, url, topic, enabled, following, last_checked, last_error
        FROM daymark.feed ORDER BY id
      `,
      sql<
        { topic: string }[]
      >`SELECT topic FROM daymark.topic_follow ORDER BY topic`,
      sql<
        { domain: string }[]
      >`SELECT domain FROM daymark.paywall ORDER BY domain`,
      sql`SELECT fewer_deals FROM daymark.reader_preference`,
    ]);
    return {
      feeds,
      fewer_deals: preference?.fewer_deals === true,
      topics: TOPICS,
      following: topics.map(({ topic }) => topic),
      paywalls: paywalls.map(({ domain }) => domain),
    };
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

  async rate(id: number, value: number) {
    const sql = database();
    return await sql.begin(async (tx) => {
      await requireArticle(tx, id);
      if (value) {
        await tx`
          INSERT INTO daymark.feedback (article_id, value, rated)
          VALUES (${id}, ${value}, ${timestamp()})
          ON CONFLICT (article_id) DO UPDATE SET value = excluded.value, rated = excluded.rated
        `;
      } else {
        await tx`DELETE FROM daymark.feedback WHERE article_id = ${id}`;
      }
      return { rating: value };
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
