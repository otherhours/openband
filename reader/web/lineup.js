/* A finite, browsable sequence. Keep the selected story when the reader returns. */
window.OpenbandLineup = (() => {
  "use strict";

  const SET_SIZE = 6;
  function read(key) {
    return window.OpenbandLocal ? window.OpenbandLocal.get(key) : localStorage.getItem(key);
  }
  function write(key, value) {
    if (window.OpenbandLocal) window.OpenbandLocal.set(key, value);
    else localStorage.setItem(key, typeof value === "string" ? value : JSON.stringify(value));
  }
  const POSITION_KEY = "openband.lineup.position.v1";
  const positionMemory = new Map();
  const completionMemory = new Set();
  const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

  const topics = [
    ["technology", /\b(tech(?:nology)?|nvidia|megaspeed|semiconductor|chips?|apple|iphone|microsoft|google|meta|chatgpt|openai|artificial intelligence|ai|computer|cyber|software|robot|gaming|internet)\b/i],
    ["politics", /\b(senat(?:e|or)|congress|election|presiden(?:t|cy)|trump|biden|schumer|pelosi|white house|government shutdown|supreme court|democrat(?:ic|s)?|republicans?|lawmakers?|gop|parliament|governor|politic(?:s|al)|u\.s\. house|us house)\b/i],
    ["science", /\b(scien(?:ce|tists?)|physics|space|nasa|spacex|rocket|astronom\w*|moon|solar|planet|climate|vaccine|medical|health|doctors?|researchers?)\b/i],
    ["business", /\b(bank(?:ing|s)?|econom(?:y|ic)|market(?:s)?|business|finance|wall street|stock(?:s)?|investors?|inflation|trade|corporation|tax(?:es)?|currency|merger)\b/i],
    ["culture", /\b(film|movie|music|theater|theatre|art(?:ist|s)?|album|oscars?|emmy|concert|celebrity|sport(?:s)?|soccer|football|basketball|world cup|athlete|book|museum)\b/i],
    ["world", /\b(world|china|chinese|ukraine|russia|europe|german(?:y)?|britain|france|israel|gaza|iran|japan|india|syria|saudi|houthi|military|war|troops?|ceasefire|u\.n\.|nato)\b/i],
  ];

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    return element;
  }

  function button(className, label, action) {
    const control = node("button", className, label);
    control.type = "button";
    control.addEventListener("click", action);
    return control;
  }

  function arrow(label, direction, action) {
    const control = button("lineup-arrow", direction < 0 ? "←" : "→", action);
    control.setAttribute("aria-label", label);
    control.title = label;
    return control;
  }

  function excerpt(article) {
    const text = (article.summary || "").replace(/\s+/g, " ").trim();
    if (!text || text.toLowerCase() === article.title.toLowerCase()) return "";
    if (text.length <= 220) return text;
    const part = text.slice(0, 218);
    const sentence = part.match(/^.{55,}[.!?](?=\s)/u);
    return sentence ? sentence[0] : part.replace(/\s+\S*$/, "").replace(/[,;:\s]+$/, "") + "…";
  }

  function editionDay(iso) {
    const date = new Date(iso);
    if (!Number.isFinite(date.getTime())) return "";
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()].join("-");
  }

  // Independent keys let two tabs complete different batches without overwriting each other.
  function completionKey(edition, id) {
    return "openband.lineup.completed.v1." + edition + "." + id;
  }

  function unreadStories(stories, generated) {
    const edition = editionDay(generated);
    return stories.filter(story => {
      const key = completionKey(edition, story.id);
      if (!window.OpenbandLocal && completionMemory.has(key)) return false;
      try { return !edition || read(key) !== "1"; }
      catch (_) { return true; }
    });
  }

  function readPosition(edition, key) {
    try {
      const saved = window.OpenbandLocal ? read(key) : positionMemory.get(key) || JSON.parse(read(key));
      return saved?.edition === edition ? saved : null;
    } catch (_) { return null; }
  }

  // Keep the main cues first so a specialist word does not displace a
  // recognizable lead topic. No outlet or rating carries a topic preference.
  const additionalCues = [
    ["technology", /\b(android|smartphones?|smartwatch(?:es)?|laptops?|playstation|nintendo|xbox|samsung|macbook|cybersecurity|data breach|ransomware|semiconductors|microchips?)\b/i],
    ["science", /\b(cancer|dementia|patients?|hospitals?|epidemic|measles|malaria|infections?|vaccines|diseases?|flu|hepatitis|coronavirus|asteroids?|lunar|eclipse|dinosaur\w*|telescope\w*)\b/i],
    ["business", /\b(earnings|profits?|ipo|gdp|unemployment|jobless|mortgages?|quarterly revenue|stock trading|stock futures|stockholders?|shareholders?|retailers?|lenders?|manufacturing|interest rates?|central bank|banknotes?|eurozone)\b/i],
    ["culture", /\b(actors?|actress(?:es)?|singers?|guitarists?|musicians?|drummer|filmmakers?|premiere|hollywood|broadway|grammys?|emmys|screenplay|box office|netflix|nfl|nba|mlb|nhl|olympics|tennis|baseball)\b/i],
  ];

  function headlineTopic(title) {
    return topics.find(([, regex]) => regex.test(title))?.[0] ||
      additionalCues.find(([, regex]) => regex.test(title))?.[0];
  }

  function topicOf(story) {
    const primary = headlineTopic(story.title);
    if (primary || !story.articles) return primary || "general";
    const sources = new Set();
    const wording = text => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const headlines = new Set([wording(story.title)]);
    const votes = new Map();
    for (const article of story.articles) {
      if (!article.source_id || !article.title || sources.has(article.source_id)) continue;
      sources.add(article.source_id);
      const key = wording(article.title);
      if (!key || headlines.has(key)) continue;
      headlines.add(key);
      const topic = headlineTopic(article.title);
      if (topic) votes.set(topic, (votes.get(topic) || 0) + 1);
    }
    for (const [topic, votesFor] of votes) {
      if (votesFor >= 2 && votesFor > headlines.size / 2) return topic;
    }
    return "general";
  }

  // Keep the strongest lead, then select the best ranked story from each
  // recognizable beat. Fill small or single-topic editions in ranking order.
  function selectHighlights(stories) {
    if (stories.length <= SET_SIZE) return stories;
    const picks = new Set([stories[0]]);
    const beats = new Set([topicOf(stories[0])]);
    for (const story of stories) {
      const beat = topicOf(story);
      if (beat === "general" || beats.has(beat)) continue;
      beats.add(beat);
      picks.add(story);
      if (picks.size === SET_SIZE) break;
    }
    for (const story of stories) {
      if (picks.size === SET_SIZE) break;
      picks.add(story);
    }
    return stories.filter(story => picks.has(story));
  }

  function variants(story) {
    const members = story.articles || [];
    const match = members.find(article => article.title === story.title && article.source === story.title_source);
    const seed = match || { title: story.title, source: story.title_source };
    const ordered = [seed, ...(story.framing || []).map(frame => frame.article || frame), ...members, ...(story.headlines || [])];
    const seen = new Set();
    return ordered.filter(article => {
      const key = article.title?.trim().toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function mount(root, { personal = false, stories, refresh, generated, filtered, getStory, getFollowupCatalog, canRemove, onRemove, onOpenArticle, onAdvance, distribution, blindspotPreview }) {
    if (!stories.length) {
      const message = node("p", "empty", filtered ? "You’ve completed all stories matching these filters." : "You’re caught up on this lineup.");
      message.setAttribute("role", "status");
      message.tabIndex = -1;
      root.replaceChildren(message);
      return;
    }
    const edition = editionDay(generated);
    const key = personal ? POSITION_KEY + ".personal" : filtered ? POSITION_KEY + ".filtered" : POSITION_KEY;
    const saved = readPosition(edition, key);
    const highlights = filtered ? stories : selectHighlights(stories);
    const hasMore = stories.length > highlights.length;
    // Older editions stored just the selected id. Keep it reachable even
    // when the story wouldn't make today's opening selection.
    const legacyFull = saved?.id && !saved.mode && !highlights.some(story => story.id === saved.id);
    let browsing = filtered || (hasMore && (saved?.mode === "all" || legacyFull));
    const local = window.OpenbandLocal;
    const ordered = local && hasMore ? [...highlights, ...stories.filter(item => !highlights.includes(item))] : stories;
    let sequence = local ? ordered : browsing ? stories : highlights;
    let current = Math.max(0, sequence.findIndex(story => story.id === saved?.id));
    let articles = [];
    let variant = 0;
    let renderedSet = -1;
    let request = 0;
    const picksTitle = highlights.length === SET_SIZE ? "Today’s six" : "Today’s lineup";

    const lineup = node("section", "lineup");
    const heading = node("div", "lineup-heading");
    const headingTitle = node("h1");
    const transport = node("div", "lineup-transport");
    const position = node("span", "lineup-position");
    const previous = arrow(local ? "Previous stories" : "Previous unread set", -1, () => turnPage(-1));
    const next = arrow(local ? "Next stories" : "Complete this set", 1, local ? () => turnPage(1) : completeSet);
    function turnPage(step) {
      select((Math.floor(current / SET_SIZE) + step) * SET_SIZE);
      if (local && (step > 0 ? next : previous).hidden) (step > 0 ? previous : next).focus();
    }
    transport.append(position, previous, next);
    heading.append(headingTitle, transport);
    heading.hidden = personal;

    const layout = node("div", "lineup-layout");
    const feature = node("article", "lineup-feature");
    const art = node("div", "lineup-art");
    art.setAttribute("aria-hidden", "true");
    const cover = node("div", "lineup-cover");
    art.append(cover);
    const body = node("div", "lineup-feature-body");
    const credit = node("div", "lineup-credit");
    const publisher = node("a", "lineup-publisher");
    publisher.target = "_blank";
    publisher.rel = "noopener noreferrer";
    publisher.addEventListener("click", () => {
      const article = articles[variant];
      if (publisher.hasAttribute("href") && article.lean_slug) onOpenArticle(article);
    });
    const age = node("time", "lineup-age");
    credit.append(publisher, age);
    const title = node("h2", "lineup-title");
    const storyLink = node("a");
    title.append(storyLink);
    title.setAttribute("aria-live", "polite");
    const label = node("span", "lineup-brief-label", "In brief");
    label.hidden = true;
    credit.prepend(label);
    const preview = node("p", "lineup-excerpt");
    const actions = node("div", "lineup-actions");
    const compare = node("a", "lineup-compare");
    const flip = button("lineup-flip", "Flip headline", () => {
      variant = (variant + 1) % articles.length;
      drawArticle();
    });
    const saveSlot = node("span", "lineup-save-slot");
    const drop = button("lineup-remove", "Remove from this edition", () => onRemove(sequence[current].id));
    const alternate = node("div", "lineup-alternate");
    const ratings = node("div", "lineup-ratings");
    if (local) {
      actions.append(compare, publisher, saveSlot);
      credit.append(flip);
    } else actions.append(saveSlot, compare, flip, drop);
    const followup = node("div", "lineup-followup");
    followup.hidden = true;
    const feedback = node("div");
    const reason = node("p", "pick-reason");
    reason.hidden = !personal;
    body.append(reason, credit, title, alternate);
    if (local) body.append(actions, preview, ratings);
    else body.append(preview, actions);
    body.append(feedback, followup);
    feature.append(art, body);

    const index = node("section", "lineup-index");
    if (stories.length === 1 && (!local || personal || filtered)) {
      index.hidden = true;
      layout.classList.add("is-single");
    }
    index.setAttribute("aria-label", "Stories in this set");
    if (local && stories.length > 1 && !personal) {
      index.tabIndex = -1;
      const jump = button("lineup-jump", "View list", () => {
        index.focus({ preventScroll: true });
        index.scrollIntoView({ block: "start" });
      });
      transport.prepend(jump);
    }
    const indexHead = node("div", "lineup-index-head");
    const setLabel = node("h2", "lineup-index-title");
    indexHead.append(setLabel);
    const rows = node("div", "lineup-rows");
    const browse = button("lineup-browse", "", () => {
      if (local) {
        select(current < SET_SIZE ? SET_SIZE : 0);
        storyLink.focus();
        return;
      }
      const previousPick = sequence[current];
      browsing = !browsing;
      sequence = browsing ? stories : highlights;
      renderedSet = -1;
      const firstNew = browsing ? stories.findIndex(story => !highlights.includes(story)) : highlights.indexOf(previousPick);
      select(Math.max(0, firstNew));
      storyLink.focus();
    });
    browse.hidden = !hasMore || filtered;
    index.append(indexHead, rows, browse);
    const complete = button("lineup-complete", "", completeSet);
    let blindspot;
    if (local && !personal && !filtered) {
      const blindspots = node("a", "lineup-blindspots", "Explore coverage gaps in Blindspots →");
      blindspots.href = "#blindspots";
      index.append(complete);
      blindspot = blindspotPreview?.(highlights, stories);
      if (blindspot) index.append(blindspot);
      index.append(blindspots);
    }
    layout.append(feature, index);
    lineup.append(heading, layout);
    root.replaceChildren(lineup);

    function drawArticle() {
      const article = articles[variant];
      const route = "#story/" + encodeURIComponent(sequence[current].id);
      storyLink.href = variant && article.id ? route + "/" + encodeURIComponent(article.id) : route;
      if (local) {
        compare.href = storyLink.hash.replace("#story/", "#compare/");
        const other = window.OpenbandCoverage.compare(sequence[current], article).alternate?.article;
        alternate.hidden = !other;
        if (other) alternate.replaceChildren(node("strong", "", other.source), node("p", "", other.title));
        label.hidden = false;
        label.textContent = article.source;
      }
      storyLink.textContent = article.title;
      publisher.textContent = local ? "Read at " + article.source : article.source;
      publisher.dataset.publisher = article.source;
      if (/^https?:\/\//i.test(article.url || "")) {
        publisher.href = article.url;
        publisher.setAttribute("aria-label", "Read at " + article.source + " (opens in a new tab)");
      } else {
        publisher.removeAttribute("href");
        publisher.removeAttribute("aria-label");
      }
      const when = Date.parse(article.published || "");
      age.hidden = !Number.isFinite(when);
      if (!age.hidden) {
        age.dateTime = article.published;
        age.textContent = dateFormat.format(when);
      }
      const brief = window.OpenbandEditorial.brief(article);
      if (!local) label.hidden = !brief;
      feature.classList.toggle("is-brief", Boolean(brief));
      preview.textContent = window.OpenbandLocal
        ? window.OpenbandCoverage.coverageBrief(sequence[current])
        : brief || excerpt(article);
      preview.hidden = !preview.textContent || (personal && sequence[current].depth === "Headline only");
      if (personal && sequence[current].depth === "Headline only") alternate.hidden = true;
      flip.hidden = articles.length < 2;
    }

    function completeSet(event) {
      if (event.detail > 1 || !lineup.isConnected) return;
      const first = Math.floor(current / SET_SIZE) * SET_SIZE;
      const batch = sequence.slice(first, first + SET_SIZE);
      if (local) {
        const keys = batch.map(story => completionKey(edition, story.id));
        local.change(keys.map(key => [key, "1"]));
        // The completed page disappears. Anchor the next render to a surviving story.
        const nextStory = sequence[first + SET_SIZE] || sequence[first - SET_SIZE];
        if (first > 0 && nextStory) rememberPosition(nextStory);
        onAdvance({keys, restore: () => {
          local.change(keys.map(key => [key, undefined]));
          rememberPosition(sequence[current]);
        }});
        return;
      }
      for (const story of batch) {
        const key = completionKey(edition, story.id);
        completionMemory.add(key);
        try { if (edition) write(key, "1"); }
        catch (_) { /* Keep session progress when storage is unavailable. */ }
      }
      const following = sequence[first + SET_SIZE];
      if (following) rememberPosition(following);
      onAdvance();
      root.querySelector(".lineup-transport button:last-child, .empty[role='status']")?.focus({ preventScroll: true });
    }

    function drawSet() {
      const group = Math.floor(current / SET_SIZE);
      if (group !== renderedSet) {
        renderedSet = group;
        if (local) browsing = filtered || group > 0;
        if (blindspot) blindspot.hidden = browsing;
        headingTitle.textContent = filtered ? "Filtered stories" : browsing ? "Full edition" : picksTitle;
        const first = group * SET_SIZE;
        const last = Math.min(first + SET_SIZE, sequence.length);
        setLabel.textContent = personal ? "Your selection" : browsing ? "Stories " + (first + 1) + "–" + last : "In the lineup";
        previous.hidden = group === 0;
        browse.textContent = browsing ? "Back to " + picksTitle.toLowerCase() : "Browse all " + stories.length + " stories";
        if (local) {
          next.hidden = last >= sequence.length;
          position.textContent = (first + 1) + "–" + last + " of " + stories.length;
          complete.textContent = "Mark " + (last - first) + (last - first === 1 ? " story" : " stories") + " read";
        } else {
          const remaining = stories.length - (last - first);
          position.textContent = (last - first) + " of " + stories.length + " unread";
          next.textContent = remaining ? "→" : "✓";
          next.title = remaining ? "Mark this set complete and show the next stories" : "Mark the final set complete";
          next.setAttribute("aria-label", next.title);
        }
        const entries = sequence.slice(first, last).map((story, i) => {
          const at = first + i;
          const row = button("lineup-row", "", () => {
            select(at);
            // On mobile the selected story moves above the list.
            if (index.getBoundingClientRect().top >= feature.getBoundingClientRect().bottom - 1) storyLink.focus();
          });
          const copy = node("span", "lineup-row-copy");
          copy.append(node("span", "lineup-row-title", story.title), node("span", "lineup-row-source", story.title_source));
          const number = node("span", "lineup-number", String(at + 1).padStart(2, "0"));
          row.append(number, copy);
          return row;
        });
        rows.replaceChildren(...entries);
      }
      Array.from(rows.children).forEach((row, i) => {
        const at = group * SET_SIZE + i;
        row.setAttribute("aria-current", String(at === current));
      });
    }

    function rememberPosition(story) {
      if (!edition) return;
      const saved = { edition, id: story.id, mode: browsing ? "all" : "picks" };
      positionMemory.set(key, saved);
      try { write(key, saved); }
      catch (_) { /* Storage is optional. */ }
    }

    async function select(at, remember = true) {
      if (at < 0 || at >= sequence.length) return;
      const revision = ++request;
      current = at;
      const story = sequence[at];
      drawSet();
      if (remember) rememberPosition(story);
      if (distribution) ratings.replaceChildren(distribution(story));
      if (personal) {
        reason.textContent = story.depth + " · " + story.reason;
        ratings.hidden = story.depth === "Headline only";
      }
      if (window.OpenbandLocal) feedback.replaceChildren(window.OpenbandLocal.feedback(story, refresh));
      cover.dataset.art = art.dataset.art = topicOf(story);
      compare.href = "#compare/" + encodeURIComponent(story.id);
      saveSlot.replaceChildren(window.OpenbandSaves.button(story, () => getStory(story.id)));
      compare.textContent = "Compare " + story.outlet_count + (story.outlet_count === 1 ? " outlet" : " outlets");
      drop.hidden = !canRemove(story);
      variant = 0;
      articles = variants(story);
      drawArticle();
      const catalog = personal && story.depth === "Headline only" ? null : getFollowupCatalog();
      window.OpenbandEditorial.renderFollowup(followup, story, catalog);
      try {
        const detail = await getStory(story.id);
        if (!detail || revision !== request || !lineup.isConnected) return;
        const headline = articles[variant].title;
        articles = variants(detail);
        variant = Math.max(0, articles.findIndex(article => article.title === headline));
        drawArticle();
        window.OpenbandEditorial.renderFollowup(followup, detail, catalog);
      } catch (_) { /* The edition headline remains available when its detail is offline. */ }
    }

    lineup.addEventListener("keydown", event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const fromRow = event.target.closest(".lineup-row");
      if (local && !fromRow && event.target !== storyLink) return;
      event.preventDefault();
      const at = current + (event.key === "ArrowLeft" ? -1 : 1);
      if (at < 0 || at >= sequence.length || !local && Math.floor(at / SET_SIZE) !== Math.floor(current / SET_SIZE)) return;
      select(at);
      if (fromRow) {
        const selectedRow = rows.querySelector('[aria-current="true"]');
        if (selectedRow?.offsetWidth) selectedRow.focus();
        else storyLink.focus();
      }
    });
    select(current, false);
  }

  return { mount, topicOf, unreadStories };
})();
