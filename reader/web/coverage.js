/* Compare the original headlines selected for each outlet in an edition. */
window.OpenbandCoverage = (() => {
  "use strict";

  const commonWords = new Set(
    "a an the and as at be by for from has have in into is it its of on or that their to was will with".split(" ")
  );

  function wording(title) {
    // Keep word order, negation, questions, amounts and attributions intact.
    return title.normalize("NFKC").toLowerCase().replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"').replace(/[–—]/g, "-")
      .replace(/\s+/g, " ").trim().replace(/\.$/, "");
  }

  function detailWords(title) {
    return new Set((wording(title).match(/[\p{L}\p{N}]+/gu) || [])
      .filter(word => !commonWords.has(word)));
  }

  function introducesDetails(original, candidate) {
    const words = detailWords(candidate);
    const shared = [...words].filter(word => original.has(word)).length;
    const additions = [...words].filter(word => !original.has(word));
    if (shared < Math.min(2, original.size)) return false;
    // A changed quantity or explicit negation can alter a headline by one word.
    return additions.length >= 2 || additions.some(word => /\d/.test(word) || ["no", "not", "never"].includes(word));
  }

  function compare(story) {
    const groups = new Map();
    const seenOutlets = new Set();
    for (const article of story.articles || []) {
      const source = article.source_id || article.source;
      if (!source || !article.title?.trim() || seenOutlets.has(source)) continue;
      seenOutlets.add(source);
      const key = wording(article.title);
      if (!groups.has(key)) groups.set(key, {key, article, outlets: []});
      const group = groups.get(key);
      group.outlets.push(article);
      if (article.title === story.title && article.source === story.title_source) group.article = article;
    }
    const leadKey = wording(story.title);
    const ordered = [...groups.values()].sort((a, b) =>
      b.outlets.length - a.outlets.length || Number(b.key === leadKey) - Number(a.key === leadKey));
    const [lead, ...other] = ordered;
    if (!lead) return {lead: null, alternate: null, remaining: []};
    const leadWords = detailWords(lead.article.title);
    const alternate = other.find(group => introducesDetails(leadWords, group.article.title));
    return {lead, alternate, remaining: other.filter(group => group !== alternate)};
  }

  function blindspotEvidence(story, pools) {
    const counts = story.camp_counts;
    if (story.added_by || !counts || !pools) return null;
    const parts = [];
    for (const [side, label] of [["left", "Left"], ["right", "Right"]]) {
      // Counter serializes an absent camp as a missing key; it means zero.
      const hits = Object.hasOwn(counts, side) ? counts[side] : 0;
      const total = pools[side];
      if (!Number.isInteger(hits) || !Number.isInteger(total) || total <= 0 || hits < 0 || hits > total) return null;
      const percentage = Math.round(1000 * hits / total) / 10;
      parts.push(label + " " + hits + " of " + total + " (" + percentage + "%)");
    }
    return parts.join(" · ") + " of responding outlets";
  }

  return {compare, blindspotEvidence};
})();
