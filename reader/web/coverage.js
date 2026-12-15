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
      return owner + " is listed as owner of " + owned + " of the " + count + " outlets covering this story.";
    }
    if (countries > 1) return "Coverage spans " + countries + " countries and " + headlines.size + " distinct headlines.";
    return headlines.size + " distinct headlines across " + count + " outlets.";
  }

  // Owner counts travel with a saved story, but the source directory does
  // not. Never attach a newer directory to an earlier bookmark.
  function ownerGroups(story, sources) {
    if (!sources) return null;
    const registry = new Map(sources.map(source => [source.id, source.owner]));
    if (registry.size !== sources.length) return null;
    const groups = new Map();
    for (const article of story.articles) {
      const owner = registry.get(article.source_id);
      if (!owner?.trim()) return null;
      if (!groups.has(owner)) groups.set(owner, []);
      groups.get(owner).push(article.source);
    }
    if (groups.size !== story.owners.length ||
        story.owners.some(([name, count]) => groups.get(name)?.length !== count)) return null;
    return groups;
  }

  function chronology(articles) {
    const stamp = article => {
      const value = Date.parse(article.published);
      return Number.isFinite(value) ? value : Infinity;
    };
    // Preserve edition order for ties and keep undated reports at the end.
    return [...articles].sort((a, b) => stamp(a) - stamp(b));
  }

  // Build once for a visit to Saved. A story ID is derived from one member
  // and can change or be reused as feeds rotate. Match retained reports only.
  function savedChanges(edition) {
    const generated = Date.parse(edition.meta.generated);
    const reports = new Map();
    const ids = new Set();
    const ambiguous = new Set();
    for (const story of edition.stories) {
      if (ids.has(story.id)) ambiguous.add(story.id);
      ids.add(story.id);
      const sources = new Set();
      for (const article of story.articles) {
        if (!article.source_id || sources.has(article.source_id)) ambiguous.add(story.id);
        sources.add(article.source_id);
        reports.set(article.id, reports.has(article.id) ? null : {article, story});
      }
    }

    return ({item, saved}) => {
      if (!item.articles || !(generated > saved)) return null;
      const sources = new Set();
      const urls = new Set();
      const revisions = [];
      let story;
      for (const before of item.articles) {
        if (!before.source_id || sources.has(before.source_id)) return null;
        sources.add(before.source_id);
        const match = reports.get(before.id);
        if (match === undefined) continue;
        // Abstain on conflicting IDs, reused URLs or a split across groups.
        if (!match || ambiguous.has(match.story.id) || (story && story !== match.story)) return null;
        const after = match.article;
        if (before.source_id !== after.source_id || before.url !== after.url) return null;
        // Same six-day window as the news grouper when both dates are known.
        if (Math.abs(Date.parse(before.published) - Date.parse(after.published)) > 6 * 86400000) return null;
        story = match.story;
        urls.add(before.url);
        if (wording(before.title) !== wording(after.title)) revisions.push({before, after});
      }
      if (urls.size < 2) return null;
      const additions = story.articles.filter(article => !sources.has(article.source_id));
      if (!revisions.length && !additions.length) return null;
      return {story, matches: urls.size, revisions, additions};
    };
  }

  return {ownerGroups, chronology, compare, distinctWords, blindspotEvidence, coverageBrief, savedChanges};
})();
