// Compose the text of a reading page from the selected publisher and this edition alone.
window.OpenbandStoryText = (() => {
  "use strict";

  const stop = new Set(("a an the and or but of to for at in on into as from by its with over after before " +
    "this that they their his her it was has have be been is are were will he she says said new").split(" "));
  const promo = /^(?:read (?:more|the (?:full |original )?(?:story|article))|continue reading|sign up|subscribe|click here|advertisement)\b/i;
  const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("en", { granularity: "sentence" }) : null;

  function clean(value) {
    return typeof value === "string" ? value.replace(/[\u200B\uFEFF]/g, "").replace(/\s+/gu, " ").trim() : "";
  }

  function words(text) {
    return new Set((text.toLowerCase().normalize("NFKC").replace(/n[’']t\b/g, " not").replace(/[’']s\b/g, "").match(/[\p{L}\p{N}]+/gu) || [])
      .filter(word => !stop.has(word)).map(word => word.length > 4 ? word.replace(/s$/, "") : word));
  }

  function overlap(a, b) {
    let count = 0;
    for (const word of a) if (b.has(word)) count++;
    return count;
  }

  function repeats(text, earlier) {
    const terms = words(text);
    if (!terms.size) return true;
    return earlier.some(prior => {
      // A different quantity or negation can change the news in one word.
      for (const word of new Set([...terms, ...prior])) {
        if ((/\d/.test(word) || ["no", "not", "never"].includes(word)) && terms.has(word) !== prior.has(word)) return false;
      }
      const shared = overlap(terms, prior);
      return shared / Math.max(terms.size, prior.size) >= 0.77 ||
        (terms.size >= 4 && shared === terms.size);
    });
  }

  function sentences(text) {
    const chunks = segmenter ? Array.from(segmenter.segment(text), item => item.segment)
      : text.split(/(?<=[.!?])\s+(?=[A-Z“"])/u);
    // Some sentence segmenters split honorifics from the name that follows.
    const result = [];
    for (const chunk of chunks.map(clean).filter(Boolean)) {
      if (result.length && /\b(?:Mr|Mrs|Ms|Dr|Rep|Sen|Gov|Gen|Lt|Prof|St)\.$/i.test(result[result.length - 1])) {
        result[result.length - 1] += " " + chunk;
      } else result.push(chunk);
    }
    return result;
  }

  function excerpt(value, earlier) {
    const chunks = sentences(clean(value));
    const kept = [];
    for (const chunk of chunks) {
      if (promo.test(chunk) || /appeared first on\b/i.test(chunk)) continue;
      if (/(?:…|\.{3})[”'"]?$/.test(chunk) && kept.length) break;
      if (repeats(chunk, earlier)) continue;
      kept.push(chunk);
      earlier.push(words(chunk));
    }
    return kept.join(" ");
  }

  const indexedSources = new Set(["publisher", "Archive.today", "Wayback Machine"]);

  function selectArticle(story, articleId) {
    const members = story.articles || [];
    if (articleId) return members.find(item => item.id === articleId);
    const lead = members.find(item => item.title === story.title && item.source === story.title_source) || members[0];
    if (!lead || indexedSources.has(lead.text_source)) return lead;
    // Keep outlet-specific routes exact. On a grouped story, open another
    // outlet's indexed report only when its headline also matches the lead.
    const anchor = words(lead.title);
    let best = lead;
    let bestScore = 0;
    for (const item of members) {
      if (!indexedSources.has(item.text_source) || !item.paragraphs?.length) continue;
      const terms = words(item.title);
      const shared = overlap(anchor, terms);
      const score = shared / Math.sqrt(anchor.size * terms.size);
      if (shared >= Math.min(3, anchor.size) && score >= 0.45 && score > bestScore) {
        best = item;
        bestScore = score;
      }
    }
    return best;
  }

  function compose(story, selectedArticle, { sourceOnly = false } = {}) {
    const members = Array.isArray(story?.articles) ? story.articles : [];
    const article = selectedArticle || members.find(item => item.title === story?.title && item.source === story?.title_source) || members[0];
    const source = clean(article?.source) || clean(story?.title_source);
    const title = clean(article?.title) || clean(story?.title);
    const seen = [words(title)];
    const paragraphs = [];
    if (indexedSources.has(article?.text_source) && Array.isArray(article.paragraphs) && article.paragraphs.length) {
      return { paragraphs: article.paragraphs, source, kind: "article", context: [] };
    }
    let remaining = article?.text_source === "feed" ? 180_000 : 12_000;
    for (const value of Array.isArray(article?.paragraphs) ? article.paragraphs : []) {
      if (remaining < 2) break;
      let text = clean(value);
      if (!text || promo.test(text)) continue;
      if (text.length <= title.length + 1 && repeats(text, seen)) continue;
      if (text.length > remaining) {
        const opening = text.slice(0, remaining - 1);
        const boundary = opening.lastIndexOf(" ");
        text = (boundary > 0 ? opening.slice(0, boundary) : opening) + "…";
        remaining = 0;
      } else remaining -= text.length;
      if (text.length <= 900) {
        paragraphs.push(text);
        continue;
      }
      // A few text-only feeds place an entire report in one block.
      let group = "";
      for (const sentence of sentences(text)) {
        if (group.length + sentence.length > 600 && group) {
          paragraphs.push(group);
          group = "";
        }
        group += (group ? " " : "") + sentence;
      }
      if (group) paragraphs.push(group);
    }
    const result = { paragraphs, source, kind: "headline", context: [] };
    if (paragraphs.length) {
      result.kind = "article";
      return result;
    }

    const lead = excerpt(article?.excerpt || article?.summary, seen);
    if (lead) {
      result.paragraphs.push(lead);
      result.kind = "excerpt";
    } else if (story?.consensus?.text && !sourceOnly) {
      const consensus = story.consensus;
      const text = excerpt(consensus.text, seen);
      const sources = Array.isArray(consensus.outlets) ? consensus.outlets.map(clean).filter(Boolean) : [];
      if (text && (sources.length || consensus.model)) {
        result.paragraphs.push(text);
        result.source = sources.length ? sources.join(" · ") : "Openband (AI summary)";
        result.kind = "consensus";
      }
    }

    // Some clusters contain two different events involving the same institution.
    // Pick context by its agreement with the selected report, not the source list order.
    const anchor = words(title + " " + (lead || ""));
    const candidates = [];
    for (const item of members) {
      const credit = clean(item?.source);
      if (!credit || credit === source) continue;
      const headline = words(clean(item.title));
      const common = overlap(anchor, headline);
      const first = clean(item.summary || item.excerpt);
      const opening = words(clean(item.title) + " " + first);
      if (!common || (common < 3 && overlap(anchor, opening) < Math.min(3, anchor.size))) continue;
      const relevance = common / Math.sqrt(anchor.size * headline.size);
      if (relevance < 0.15) continue;
      const body = Array.isArray(item.paragraphs) ? item.paragraphs.slice(0, 3) : [];
      const passages = [first, ...body].flatMap(part => sentences(clean(part)));
      const familiar = new Set([...headline, ...seen.flatMap(set => [...set])]);
      for (const part of passages) {
        if (part.length < 30 || part.length > 350 || /(?:…|\.{3})[”'"]?$/.test(part) ||
            promo.test(part) || /appeared first on\b/i.test(part) || repeats(part, seen)) continue;
        // A quotation without a named speaker cannot stand on its own.
        if ((part.match(/"/g) || []).length % 2 || part.includes("“") !== part.includes("”") ||
            /^[“"‘][\s\S]*[”"’][.!?]?$/.test(part)) continue;
        const terms = words(part);
        const fresh = terms.size - overlap(terms, familiar);
        if (fresh < 3) continue;
        const dependent = /^(?:he|she|they|it|that|these|those|this|however|but|also)\b/iu.test(part);
        const score = relevance + (body.length ? 0.22 : 0) + 0.35 * Math.min(fresh, 12) / 12 +
          0.12 * fresh / terms.size -
          (dependent ? 0.3 : 0);
        candidates.push({ item, text: part, score });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    const used = new Set([source, ...(result.kind === "consensus" ? story.consensus.outlets || [] : [])]);
    for (const { item, text } of candidates) {
      const credit = clean(item.source);
      if (used.has(credit) || repeats(text, seen)) continue;
      if (result.kind === "headline" && !sourceOnly) {
        result.paragraphs.push(text);
        result.source = credit;
        result.kind = "excerpt";
      } else {
        const row = { source: credit, text };
        if (item.id && item.paragraphs?.length) {
          row.articleId = item.id;
          row.title = clean(item.title);
        }
        result.context.push(row);
      }
      seen.push(words(text));
      used.add(credit);
      if (result.context.length === 2) break;
    }
    return result;
  }

  return { compose, selectArticle };
})();
