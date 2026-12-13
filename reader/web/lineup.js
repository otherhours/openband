/* A finite, browsable sequence. Keep the selected story when the reader returns. */
window.OpenbandLineup = (() => {
  "use strict";

  const SET_SIZE = 6;
  const POSITION_KEY = "openband.lineup.position.v1";
  const positionMemory = new Map();
  const completionMemory = new Set();
  const completionPrefix = "openband.lineup.completed.v1.";
  let lastCleanup;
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
    return completionPrefix + edition + "." + id;
  }

  function pruneCompletions(edition) {
    const today = new Date();
    const day = editionDay(today);
    // Historical portable editions should never prune another edition’s progress.
    if (lastCleanup === day || edition !== day) return;
    lastCleanup = day;
    const cutoff = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 14);
    const expired = key => {
      if (!key?.startsWith(completionPrefix)) return false;
      const match = /^(\d{4})-(\d{1,2})-(\d{1,2})\.[\w-]+$/.exec(key.slice(completionPrefix.length));
      if (!match) return false;
      const date = new Date(+match[1], +match[2] - 1, +match[3]);
      return date < cutoff && editionDay(date) === match[1] + "-" + match[2] + "-" + match[3];
    };
    for (const key of completionMemory) if (expired(key)) completionMemory.delete(key);
    try {
      const keys = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (expired(key) && localStorage.getItem(key) === "1") keys.push(key);
      }
      for (const key of keys) localStorage.removeItem(key);
    } catch { /* Retention never blocks reading. */ }
  }

  function unreadStories(stories, generated) {
    const edition = editionDay(generated);
    pruneCompletions(edition);
    return stories.filter(story => {
      const key = completionKey(edition, story.id);
      if (completionMemory.has(key)) return false;
      try { return !edition || localStorage.getItem(key) !== "1"; }
      catch (_) { return true; }
    });
  }

  function readPosition(edition, key) {
    try {
      const saved = positionMemory.get(key) || JSON.parse(localStorage.getItem(key));
      return saved?.edition === edition ? saved : null;
    } catch (_) { return null; }
  }

  function topicOf(story) {
    return topics.find(([, regex]) => regex.test(story.title))?.[0] || "general";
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

  function mount(root, { stories, generated, filtered, getStory, getFollowupCatalog, canRemove, onRemove, onOpenArticle, onAdvance }) {
    if (!stories.length) {
      const message = node("p", "empty", filtered ? "You’ve completed all stories matching these filters." : "You’re caught up on this lineup.");
      message.setAttribute("role", "status");
      message.tabIndex = -1;
      root.replaceChildren(message);
      return;
    }
    const edition = editionDay(generated);
    const key = filtered ? POSITION_KEY + ".filtered" : POSITION_KEY;
    const saved = readPosition(edition, key);
    const highlights = filtered ? stories : selectHighlights(stories);
    const hasMore = stories.length > highlights.length;
    // Older editions stored just the selected id. Keep it reachable even
    // when the story wouldn't make today's opening selection.
    const legacyFull = saved?.id && !saved.mode && !highlights.some(story => story.id === saved.id);
    let browsing = filtered || (hasMore && (saved?.mode === "all" || legacyFull));
    let sequence = browsing ? stories : highlights;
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
    const previous = arrow("Previous unread set", -1, () => select((Math.floor(current / SET_SIZE) - 1) * SET_SIZE));
    const next = arrow("Complete this set", 1, completeSet);
    transport.append(position, previous, next);
    heading.append(headingTitle, transport);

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
    actions.append(saveSlot, compare, flip, drop);
    const followup = node("div", "lineup-followup");
    followup.hidden = true;
    body.append(credit, title, preview, actions, followup);
    feature.append(art, body);

    const index = node("section", "lineup-index");
    if (stories.length === 1) {
      index.hidden = true;
      layout.classList.add("is-single");
    }
    index.setAttribute("aria-label", "Stories in this set");
    const indexHead = node("div", "lineup-index-head");
    const setLabel = node("h2", "lineup-index-title");
    indexHead.append(setLabel);
    const rows = node("div", "lineup-rows");
    const browse = button("lineup-browse", "", () => {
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
    layout.append(feature, index);
    lineup.append(heading, layout);
    root.replaceChildren(lineup);

    function drawArticle() {
      const article = articles[variant];
      const route = "#story/" + encodeURIComponent(sequence[current].id);
      storyLink.href = variant && article.id ? route + "/" + encodeURIComponent(article.id) : route;
      storyLink.textContent = article.title;
      publisher.textContent = article.source;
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
      label.hidden = !brief;
      feature.classList.toggle("is-brief", Boolean(brief));
      preview.textContent = brief || excerpt(article);
      preview.hidden = !preview.textContent;
      flip.hidden = articles.length < 2;
    }

    function completeSet(event) {
      if (event.detail > 1 || !lineup.isConnected) return;
      const first = Math.floor(current / SET_SIZE) * SET_SIZE;
      const batch = sequence.slice(first, first + SET_SIZE);
      for (const story of batch) {
        const key = completionKey(edition, story.id);
        completionMemory.add(key);
        try { if (edition) localStorage.setItem(key, "1"); }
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
        headingTitle.textContent = filtered ? "Filtered stories" : browsing ? "Full edition" : picksTitle;
        const first = group * SET_SIZE;
        const last = Math.min(first + SET_SIZE, sequence.length);
        setLabel.textContent = browsing ? "Stories " + (first + 1) + "–" + last : "In the lineup";
        const remaining = stories.length - (last - first);
        position.textContent = (last - first) + " of " + stories.length + " unread";
        previous.hidden = group === 0;
        next.textContent = remaining ? "→" : "✓";
        next.title = remaining ? "Mark this set complete and show the next stories" : "Mark the final set complete";
        next.setAttribute("aria-label", next.title);
        browse.textContent = browsing ? "Back to " + picksTitle.toLowerCase() : "Browse all " + stories.length + " stories";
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
      try { localStorage.setItem(key, JSON.stringify(saved)); }
      catch (_) { /* Storage is optional. */ }
    }

    async function select(at, remember = true) {
      if (at < 0 || at >= sequence.length) return;
      const revision = ++request;
      current = at;
      const story = sequence[at];
      if (remember) rememberPosition(story);
      drawSet();
      cover.dataset.art = art.dataset.art = topicOf(story);
      compare.href = "#compare/" + encodeURIComponent(story.id);
      saveSlot.replaceChildren(window.OpenbandSaves.button(story, () => getStory(story.id)));
      compare.textContent = "Compare " + story.outlet_count + (story.outlet_count === 1 ? " outlet" : " outlets");
      drop.hidden = !canRemove(story);
      variant = 0;
      articles = variants(story);
      drawArticle();
      const catalog = getFollowupCatalog();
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
      event.preventDefault();
      const fromRow = event.target.closest(".lineup-row");
      const at = current + (event.key === "ArrowLeft" ? -1 : 1);
      if (at < 0 || Math.floor(at / SET_SIZE) !== Math.floor(current / SET_SIZE)) return;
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
