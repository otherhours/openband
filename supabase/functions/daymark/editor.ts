/** Commit a complete, dated Daymark edition atomically. */
import { cleanExcerpt, publisherKey, timestamp } from "./feeds.ts";
import {
  distinctReports,
  freshReports,
  frontPage,
  personalPage,
  publicationWindow,
  sourceNote,
} from "./editor_rank.ts";
import type {
  EditorialArticle,
  EditorialFeedback,
  ReportingSource,
} from "./editor_rank.ts";
import { database } from "./storage.ts";
import { type FeatureCandidate, featurePick } from "./feature.ts";
import { linkEditionThreads } from "./continuity.ts";
import { BACKGROUND_DAYS, backgroundPick } from "./background.ts";

export { currentDay, isEditionDay } from "./editor_rank.ts";

export async function publish(
  day: string,
  now: Date,
  zone: string,
): Promise<"published" | "existing" | "empty"> {
  const { cutoff, from, before } = publicationWindow(day, now, zone);
  return await database().begin(
    async (sql): Promise<"published" | "existing" | "empty"> => {
      // Other invocations can update feeds concurrently, but the approved edition
      // date gets exactly one complete selection.
      await sql`select pg_advisory_xact_lock(hashtext('daymark-edition'), hashtext(${day}))`;
      const [existing] =
        await sql`select 1 from daymark.edition where day = ${day}`;
      if (existing) return "existing";

      const articles = await sql<(EditorialArticle & {url: string; caption: string})[]>`
      select a.id, a.title, a.excerpt, a.url,
             case when a.title ilike 'APOD:%' then a.body else '' end as caption, a.publisher, a.domain, a.topic, a.image,
             a.published, a.resolved, length(trim(a.body)) as body_chars, max(f.priority) as priority,
             max(f.following) as following,
             min(case when f.following = 1 then f.name end) as follow_name
      from daymark.article a
      join daymark.article_feed af on af.article_id = a.id
      join daymark.feed f on f.id = af.feed_id and f.enabled = 1
      where a.published >= ${timestamp(from)} and a.published < ${
        timestamp(before)
      }
      group by a.id
      order by a.published desc, a.id
      limit 360
    `;

      const previous = await sql<Pick<EditorialArticle, "id" | "title">[]>`
        with recent as (select day from daymark.edition where day < ${day} order by day desc limit 7)
        select c.article_id as id, s.title from recent join daymark.story s using(day)
        join daymark.story_article c on c.story_id = s.id and c.position = 1
        union all select r.article_id, a.title from recent join daymark.recommendation r using(day)
        join daymark.article a on a.id = r.article_id
        union all select f.article_id, a.title from recent join daymark.edition_feature f using(day)
        join daymark.article a on a.id = f.article_id
      `;
      const fresh = freshReports(articles, previous);
      for (const article of fresh) {
        article.excerpt = cleanExcerpt(article.excerpt, article.title, article.url, article.caption);
      }

      const cutoffStamp = timestamp(new Date(cutoff));
      const [followed, feedback, [preference]] = await Promise.all([
        sql<{ topic: string }[]>`select topic from daymark.topic_follow`,
        sql<EditorialFeedback[]>`
        select f.article_id as id, a.title, a.domain, a.topic, f.value, f.rated
        from daymark.feedback f join daymark.article a on a.id = f.article_id
        where f.rated <= ${cutoffStamp} order by f.rated desc, f.article_id limit 360
      `,
        sql`select fewer_deals from daymark.reader_preference`,
      ]);

      const selectedIds = new Set(
        distinctReports(
          [...fresh].sort((a, b) =>
            b.priority - a.priority || b.resolved - a.resolved
          ),
        ).map((article) => article.id),
      );
      const independent = fresh.filter((article) =>
        selectedIds.has(article.id)
      );
      const front = frontPage(independent, cutoff, publisherKey);
      const shown = new Set(
        front.flatMap(({ coverage }) => coverage.map(({ id }) => String(id))),
      );
      const topics = new Set(followed.map(({ topic }) => topic));

      const leadStory = front[0];
      const search = (leadStory?.lead.title.match(/[\p{L}\p{N}]{3,}/gu) ?? [])
        .slice(0, 30).join(" | ");
      const history = search
        ? await sql<ReportingSource[]>`
        with search as (select to_tsquery('simple', ${search}) as terms)
        select a.id, a.title, a.excerpt, a.publisher, a.domain, a.topic, a.published, a.resolved
        from daymark.article a cross join search
        where a.topic = ${leadStory.lead.topic} and a.resolved = 1
          and a.published >= ${
          timestamp(new Date(cutoff - BACKGROUND_DAYS * 86400000))
        }
          and a.published < ${timestamp(from)}
          and to_tsvector('simple', a.title) @@ search.terms
          and exists(select 1 from daymark.article_feed af join daymark.feed f on f.id = af.feed_id
            where af.article_id = a.id and f.enabled = 1)
          and not exists(select 1 from daymark.feedback f where f.article_id = a.id and f.value = -1)
        order by ts_rank(to_tsvector('simple', a.title), search.terms) desc, a.published desc, a.id
        limit 96`
        : [];
      const background = backgroundPick(
        leadStory?.coverage ?? [],
        history,
        cutoff,
        from.getTime(),
      );
      if (background) shown.add(String(background.id));

      // Keep one rolling shelf of complete feed pieces. A piece already picked
      // for a previous issue or marked down by the owner has had its turn.
      const shelf = await sql<FeatureCandidate[]>`
        with candidates as (
          select a.id, a.domain, a.published, max(f.following) as following,
            exists(select 1 from daymark.topic_follow t where t.topic = a.topic) as interest
          from daymark.article a
          join daymark.article_feed af on af.article_id = a.id
          join daymark.feed f on f.id = af.feed_id and f.enabled = 1
          where a.published >= ${timestamp(new Date(cutoff - 28 * 86400000))}
            and a.published < ${timestamp(before)}
            and a.resolved = 1 and length(a.body) >= 4000
            and not exists(select 1 from daymark.feedback r where r.article_id = a.id and r.value = -1)
            and not exists(select 1 from daymark.edition_feature e where e.article_id = a.id)
            and not exists(select 1 from daymark.story_article sa where sa.article_id = a.id)
            and not exists(select 1 from daymark.recommendation r where r.article_id = a.id)
            and a.id != all(${sql.array([...shown].map(Number), 20)}::bigint[])
          group by a.id
        ), ranked as (
          select *, row_number() over (partition by domain order by published desc, id) as per_source
          from candidates
        )
        select a.id, a.url, a.title, a.excerpt, a.publisher, a.topic, a.body, r.following
        from ranked r join daymark.article a on a.id = r.id
        order by (r.id::text = coalesce((select value from daymark.config where key = ${
        "feature:" + day
      }), '')) desc,
          r.per_source, r.following desc, r.interest desc, r.published desc, r.id
        limit 24
      `;
      const cover = front.flatMap((story) => story.coverage);
      const distinctShelf = distinctReports<
        ReportingSource | FeatureCandidate
      >([
        ...cover,
        ...(background ? [background] : []),
        ...shelf,
      ]).filter((article): article is FeatureCandidate => "body" in article);
      const feature = featurePick(freshReports(distinctShelf, previous), topics);
      if (!articles.length && !feature) return "empty";
      if (feature) shown.add(String(feature.article.id));

      const recommendations = personalPage(
        independent,
        shown,
        topics,
        feedback,
        cutoff,
        preference?.fewer_deals === true,
      );
      await sql`insert into daymark.edition (day, created) values (${day}, ${
        timestamp(now)
      })`;
      const linkedArticles: {
        story_id: string | number;
        position: number;
        article_id: string | number;
        question: string;
        role: string;
        contribution: string | null;
        is_background: boolean;
      }[] = [];
      for (const [index, { lead, coverage }] of front.entries()) {
        const attribution = coverage.find(({ excerpt }) => excerpt) ?? lead;
        const image = coverage.find((article) => article.image)?.image ?? "";
        const [story] = await sql<{ id: string | number }[]>`
        insert into daymark.story (day, position, title, excerpt, credit, topic, image)
        values (${day}, ${index + 1}, ${lead.title}, ${attribution.excerpt},
                ${attribution.publisher}, ${lead.topic}, ${image})
        returning id
      `;
        const sources = index === 0 && background
          ? [...coverage, background]
          : coverage;
        for (const [position, article] of sources.entries()) {
          linkedArticles.push({
            story_id: story.id,
            position: position + 1,
            article_id: article.id,
            ...sourceNote(article, position === 0),
            is_background: article === background,
          });
        }
      }
      if (linkedArticles.length) {
        await sql`insert into daymark.story_article ${sql(linkedArticles)}`;
      }
      await linkEditionThreads(sql, day);
      if (feature) {
        await sql`
          insert into daymark.edition_feature (day, article_id, minutes, reason)
          values (${day}, ${feature.article.id}, ${feature.minutes}, ${feature.reason})
          on conflict (article_id) do nothing
        `;
      }
      if (recommendations.length) {
        await sql`insert into daymark.recommendation ${
          sql(
            recommendations.map(({ articleId, reason }, index) => ({
              day,
              position: index + 1,
              article_id: articleId,
              reason,
            })),
          )
        }`;
      }
      return "published";
    },
  );
}
