/* A finite, browsable sequence. Keep the selected story when the reader returns. */
window.OpenbandLineup = (() => {
  "use strict";

  const SET_SIZE = 6;
  const POSITION_KEY = "openband.lineup.position.v1";
  const positionMemory = new Map();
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

  function mount(root, { stories, generated, filtered, getStory, getFollowupCatalog, canRemove, onRemove, onOpenArticle }) {
    if (!stories.length) {
      root.replaceChildren(node("p", "empty", "No stories match these filters."));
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
    const previous = arrow("Previous story", -1, () => select(current - 1));
    const next = arrow("Next story", 1, () => select(current + 1));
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
    const setNav = node("div", "lineup-set-nav");
    const setBack = arrow("Previous set", -1, () => select((Math.floor(current / SET_SIZE) - 1) * SET_SIZE));
    const setNext = arrow("Next set", 1, () => select((Math.floor(current / SET_SIZE) + 1) * SET_SIZE));
    setNav.append(setBack, setNext);
    const setLabel = node("h2", "lineup-index-title");
    const mobileLabel = node("h2", "lineup-up-next", "Up next");
    indexHead.append(setLabel, mobileLabel, setNav);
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

    function drawSet() {
      const group = Math.floor(current / SET_SIZE);
      if (group !== renderedSet) {
        renderedSet = group;
        headingTitle.textContent = filtered ? "Filtered stories" : browsing ? "Full edition" : picksTitle;
        const first = group * SET_SIZE;
        const last = Math.min(first + SET_SIZE, sequence.length);
        setLabel.textContent = browsing ? "Stories " + (first + 1) + "–" + last : "In the lineup";
        setNav.hidden = !browsing || sequence.length <= SET_SIZE;
        browse.textContent = browsing ? "Back to " + picksTitle.toLowerCase() : "Browse all " + stories.length + " stories";
        const entries = sequence.slice(first, last).map((story, i) => {
          const at = first + i;
          const row = button("lineup-row", "", () => {
            select(at);
            // On a phone selecting the row removes it from Up next. Put
            // focus on the story the reader asked for, above that list.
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
        row.dataset.earlier = String(at < current);
      });
      const hasUpcomingRow = current + 1 < Math.min(sequence.length, (group + 1) * SET_SIZE);
      index.classList.toggle("is-end-of-page", !hasUpcomingRow);
      index.classList.toggle("is-last-pick", !hasUpcomingRow && setNav.hidden);
      mobileLabel.textContent = hasUpcomingRow ? "Up next" : "Browse stories";
      setBack.disabled = group === 0;
      setNext.disabled = (group + 1) * SET_SIZE >= sequence.length;
    }

    async function select(at, remember = true) {
      if (at < 0 || at >= sequence.length) return;
      const revision = ++request;
      current = at;
      const story = sequence[at];
      if (remember && edition) {
        const saved = { edition, id: story.id, mode: browsing ? "all" : "picks" };
        positionMemory.set(key, saved);
        try { localStorage.setItem(key, JSON.stringify(saved)); }
        catch (_) { /* Storage is optional. */ }
      }
      drawSet();
      position.textContent = (at + 1) + " of " + sequence.length;
      position.setAttribute("aria-label", "Story " + position.textContent);
      previous.disabled = at === 0;
      next.disabled = at === sequence.length - 1;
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
      select(current + (event.key === "ArrowLeft" ? -1 : 1));
      if (fromRow) {
        const selectedRow = rows.querySelector('[aria-current="true"]');
        if (selectedRow?.offsetWidth) selectedRow.focus();
        else storyLink.focus();
      }
    });
    select(current, false);
  }

  return { mount, topicOf };
})();
