import { isShoppingDeal, routinePromotion } from "./editor_rank.ts";
import { sanitizeMarkup } from "./feeds.ts";
import { feedPreview } from "./reader.ts";

export type FeatureCandidate = {
  id: number;
  url: string;
  title: string;
  excerpt: string;
  publisher: string;
  topic: string;
  body: string;
  following: number;
};

/** The stored feed body is the same source the reader opens. */
export function featurePick(
  candidates: FeatureCandidate[],
  follows: Set<string>,
): { article: FeatureCandidate; reason: string; minutes: number } | null {
  for (const article of candidates) {
    if (
      routinePromotion(article.title) || isShoppingDeal(article.title) || feedPreview(article.body, article.url)
    ) continue;
    const text = sanitizeMarkup(article.body).text;
    const words =
      text.match(/[\p{L}\p{N}]+(?:[’'-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
    if (words < 1000) continue;
    const reason = article.following
      ? `From ${article.publisher}, a source you follow.`
      : follows.has(article.topic)
      ? `A longer read in ${article.topic}, one of your interests.`
      : `A longer read from ${article.publisher}.`;
    return { article, reason, minutes: Math.ceil(words / 220) };
  }
  return null;
}
