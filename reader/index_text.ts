// One worker process per edition. The browser only receives completed results.
import { archiveCandidates } from "../supabase/functions/daymark/archives.ts";
import { publisherArticleURL } from "../supabase/functions/daymark/feeds.ts";
import { readArticleParagraphs } from "../supabase/functions/daymark/reader.ts";

interface Target {
  url: string;
  title: string;
  excerpt: string;
  feedLength: number;
}
type Body = { paragraphs: string[]; text_source: string; text_url: string };
const providers = {
  resolve: publisherArticleURL,
  read: readArticleParagraphs,
  archives: archiveCandidates,
};

function improves(
  target: Target,
  paragraphs: string[] | null,
): paragraphs is string[] {
  if (!paragraphs?.length) return false;
  const text = paragraphs.join(" ").toLowerCase();
  const preview = target.excerpt.toLowerCase().replace(/(?:…|\.{3})$/, "")
    .trim();
  return text.length >= target.feedLength && !preview.includes(text) &&
    !(preview.length > 80 && text.startsWith(preview) &&
      text.length < preview.length + 35);
}

async function eachUntil<T>(
  items: T[],
  workers: number,
  deadline: number,
  visit: (item: T) => Promise<void>,
) {
  let next = 0;
  async function work() {
    while (next < items.length && Date.now() < deadline) {
      await visit(items[next++]);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(items.length, workers) }, work),
  );
}

export async function indexArticles(targets: Target[], services = providers) {
  // Publisher requests get their own queue. A slow archive cannot consume the
  // whole edition's budget before other publishers have had a first attempt.
  const start = Date.now();
  const results = new Map<string, Body | null>();
  const pending = new Map<string, string>();
  await eachUntil(targets, 16, start + 180_000, async (target) => {
    const url = await services.resolve(target.url);
    if (!url) {
      results.set(target.url, null);
      return;
    }
    const paragraphs = await services.read(url, "publisher", url, target.title);
    if (improves(target, paragraphs)) {
      results.set(target.url, {
        paragraphs,
        text_source: "publisher",
        text_url: url,
      });
    } else pending.set(target.url, url);
  });
  // Preserve edition priority even when a lower-ranked publisher replied first.
  await eachUntil(
    targets.filter((t) => pending.has(t.url)),
    6,
    start + 300_000,
    async (target) => {
      const url = pending.get(target.url)!;
      for await (const copy of services.archives(url)) {
        if (copy.status !== "found") continue;
        const paragraphs = await services.read(
          copy.url,
          "archive",
          url,
          target.title,
        );
        if (improves(target, paragraphs)) {
          results.set(target.url, {
            paragraphs,
            text_source: copy.provider,
            text_url: copy.url,
          });
          return;
        }
      }
      results.set(target.url, null);
    },
  );
  return Object.fromEntries(results);
}

if (import.meta.main) {
  const targets: Target[] = await new Response(Deno.stdin.readable).json();
  console.log(JSON.stringify(await indexArticles(targets)));
}
