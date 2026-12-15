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

  // Literal word differences only. Preserve punctuation, casing and attribution.
  function distinctWords(title, otherTitle) {
    const other = detailWords(otherTitle);
    return title.split(/([\p{L}\p{N}]+)/u).map((text, index) => ({
      text, distinct: index % 2 === 1 && !commonWords.has(text.toLowerCase()) && !other.has(text.toLowerCase()),
    }));
  }

  function introducesDetails(original, candidate) {
    const words = detailWords(candidate);
    const shared = [...words].filter(word => original.has(word)).length;
    const additions = [...words].filter(word => !original.has(word));
    if (shared < Math.min(2, original.size)) return false;
    // A changed quantity or explicit negation can alter a headline by one word.
    return additions.length >= 2 || additions.some(word => /\d/.test(word) || ["no", "not", "never"].includes(word));
  }

  function compare(story, selected) {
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
    // Keep the chosen outlet first when arriving from a flipped headline.
    if (selected) {
      const index = ordered.findIndex(group => group.outlets.includes(selected));
      if (index >= 0) {
        const [chosen] = ordered.splice(index, 1);
        chosen.article = selected;
        ordered.unshift(chosen);
      }
    }
    const [lead, ...other] = ordered;
    if (!lead) return {lead: null, alternate: null, remaining: []};
    const leadWords = detailWords(lead.article.title);
    const alternate = other.find(group => introducesDetails(leadWords, group.article.title)) || (selected && other[0]);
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

  // Summarize what this edition measured, without extracting article prose.
  function coverageBrief(story) {
    const articles = story.articles || story.headlines || [];
    const count = articles.length;
    if (count < 2) return "";
    const headlines = new Map();
    for (const article of articles) {
      const title = wording(article.title);
      headlines.set(title, (headlines.get(title) || 0) + 1);
    }
    const same = Math.max(...headlines.values());
    const [owner, owned] = story.owners?.[0] || [];
    const countries = story.countries?.length;
    if (same === count) return "All " + count + " outlets in this edition used the same headline.";
    if (same >= 3) return same + " of the " + count + " outlets used the same headline.";
    if (owned > 1 && owner && owned / count >= 0.3) {
      return owner + " owns " + owned + " of the " + count + " outlets covering this story.";
    }
    if (countries > 1) return "Coverage spans " + countries + " countries and " + headlines.size + " distinct headlines.";
    return headlines.size + " distinct headlines across " + count + " outlets.";
  }

  function chronology(articles) {
    const stamp = article => {
      const value = Date.parse(article.published);
      return Number.isFinite(value) ? value : Infinity;
    };
    // Preserve edition order for ties and keep undated reports at the end.
    return [...articles].sort((a, b) => stamp(a) - stamp(b));
  }

  return {chronology, compare, distinctWords, blindspotEvidence, coverageBrief};
})();
