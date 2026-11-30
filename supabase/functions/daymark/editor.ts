/** Commit a complete, dated Daymark edition atomically. */
import { publisherKey, timestamp } from "./feeds.ts";
import { frontPage, personalPage, publicationWindow } from "./editor_rank.ts";
import type { EditorialArticle, EditorialFeedback } from "./editor_rank.ts";
import { database } from "./storage.ts";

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

      const articles = await sql<EditorialArticle[]>`
      select a.id, a.title, a.excerpt, a.publisher, a.domain, a.topic, a.image,
             a.published, a.resolved, max(f.priority) as priority,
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
      if (!articles.length) return "empty";

      const cutoffStamp = timestamp(new Date(cutoff));
      const [followed, feedback, [preference]] = await Promise.all([
        sql<{ topic: string }[]>`select topic from daymark.topic_follow`,
        sql<EditorialFeedback[]>`
        select f.article_id as id, a.domain, a.topic, f.value, f.rated
        from daymark.feedback f join daymark.article a on a.id = f.article_id
        where f.rated <= ${cutoffStamp}
      `,
        sql`select fewer_deals from daymark.reader_preference`,
      ]);

      const front = frontPage(articles, cutoff, publisherKey);
      const shown = new Set(
        front.flatMap(({ coverage }) => coverage.map(({ id }) => String(id))),
      );
      const recommendations = personalPage(
        articles,
        shown,
        new Set(followed.map(({ topic }) => topic)),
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
        for (const [position, article] of coverage.entries()) {
          linkedArticles.push({
            story_id: story.id,
            position: position + 1,
            article_id: article.id,
          });
        }
      }
      if (linkedArticles.length) {
        await sql`insert into daymark.story_article ${sql(linkedArticles)}`;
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
