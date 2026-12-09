/* A finite, browsable sequence. Keep the selected story when the reader returns. */
window.OpenbandLineup = (() => {
  "use strict";

  const SET_SIZE = 6;
  const POSITION_KEY = "openband.lineup.position.v1";
  let positionMemory = null;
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

  function readPosition(edition) {
    if (positionMemory?.edition === edition) return positionMemory.id;
    try {
      const saved = JSON.parse(localStorage.getItem(POSITION_KEY));
      return saved?.edition === edition ? saved.id : null;
    } catch (_) { return null; }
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

  function mount(root, { stories, generated, getStory, canRemove, onRemove, onOpenArticle }) {
    const edition = editionDay(generated);
    const selectedId = readPosition(edition);
    let current = Math.max(0, stories.findIndex(story => story.id === selectedId));
    let articles = [];
    let variant = 0;
    let renderedSet = -1;
    let request = 0;

    const lineup = node("section", "lineup");
    const heading = node("div", "lineup-heading");
    const transport = node("div", "lineup-transport");
    const position = node("span", "lineup-position");
    const previous = arrow("Previous story", -1, () => select(current - 1));
    const next = arrow("Next story", 1, () => select(current + 1));
    transport.append(position, previous, next);
    heading.append(node("h1", "", "The lineup"), transport);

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
    title.tabIndex = -1;
    title.setAttribute("aria-live", "polite");
    const preview = node("p", "lineup-excerpt");
    const actions = node("div", "lineup-actions");
    const compare = node("a", "lineup-compare");
    const flip = button("lineup-flip", "Flip headline", () => {
      variant = (variant + 1) % articles.length;
      drawArticle();
    });
    const drop = button("lineup-remove", "Remove from this edition", () => onRemove(stories[current].id));
    actions.append(compare, flip, drop);
    body.append(credit, title, preview, actions);
    feature.append(art, body);

    const index = node("section", "lineup-index");
    index.setAttribute("aria-label", "Stories in this set");
    const indexHead = node("div", "lineup-index-head");
    const setNav = node("div", "lineup-set-nav");
    const setBack = arrow("Previous set", -1, () => select((Math.floor(current / SET_SIZE) - 1) * SET_SIZE));
    const setNext = arrow("Next set", 1, () => select((Math.floor(current / SET_SIZE) + 1) * SET_SIZE));
    setNav.append(setBack, setNext);
    const setLabel = node("h2");
    indexHead.append(setLabel, setNav);
    const rows = node("div", "lineup-rows");
    index.append(indexHead, rows);
    layout.append(feature, index);
    lineup.append(heading, layout);
    root.replaceChildren(lineup);

    function drawArticle() {
      const article = articles[variant];
      title.textContent = article.title;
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
      preview.textContent = excerpt(article);
      preview.hidden = !preview.textContent;
      flip.hidden = articles.length < 2;
    }

    function drawSet() {
      const group = Math.floor(current / SET_SIZE);
      if (group !== renderedSet) {
        renderedSet = group;
        setLabel.textContent = "Set " + (group + 1) + " of " + Math.ceil(stories.length / SET_SIZE);
        const first = group * SET_SIZE;
        const entries = stories.slice(first, first + SET_SIZE).map((story, i) => {
          const at = first + i;
          const row = button("lineup-row", "", () => {
            select(at);
            // In the stacked layout the index can be an entire screen below the story.
            if (index.getBoundingClientRect().top >= feature.getBoundingClientRect().bottom - 1 &&
                title.getBoundingClientRect().bottom <= 0) {
              title.focus({ preventScroll: true });
              title.scrollIntoView({ block: "center" });
            }
          });
          const copy = node("span", "lineup-row-copy");
          copy.append(node("span", "lineup-row-title", story.title), node("span", "lineup-row-source", story.title_source));
          const number = node("span", "lineup-number", String(i + 1).padStart(2, "0"));
          row.append(number, copy);
          return row;
        });
        rows.replaceChildren(...entries);
      }
      Array.from(rows.children).forEach((row, i) => {
        row.setAttribute("aria-current", String(group * SET_SIZE + i === current));
      });
      setBack.disabled = group === 0;
      setNext.disabled = (group + 1) * SET_SIZE >= stories.length;
    }

    async function select(at, remember = true) {
      if (at < 0 || at >= stories.length) return;
      const revision = ++request;
      current = at;
      const story = stories[at];
      if (remember && edition) {
        positionMemory = { edition, id: story.id };
        try { localStorage.setItem(POSITION_KEY, JSON.stringify(positionMemory)); }
        catch (_) { /* Storage is optional. */ }
      }
      drawSet();
      const inSet = at % SET_SIZE;
      position.textContent = "Story " + (inSet + 1) + " of " + Math.min(SET_SIZE, stories.length - at + inSet);
      position.setAttribute("aria-label", "Story " + (at + 1) + " of " + stories.length);
      previous.disabled = at === 0;
      next.disabled = at === stories.length - 1;
      const topic = topics.find(([, regex]) => regex.test(story.title))?.[0] || "general";
      cover.dataset.art = art.dataset.art = topic;
      compare.href = "#story/" + encodeURIComponent(story.id);
      compare.textContent = "Compare " + story.outlet_count + (story.outlet_count === 1 ? " outlet" : " outlets");
      drop.hidden = !canRemove(story);
      variant = 0;
      articles = variants(story);
      drawArticle();
      try {
        const detail = await getStory(story.id);
        if (!detail || revision !== request || !lineup.isConnected) return;
        const headline = articles[variant].title;
        articles = variants(detail);
        variant = Math.max(0, articles.findIndex(article => article.title === headline));
        drawArticle();
      } catch (_) { /* The edition headline remains available when its detail is offline. */ }
    }

    lineup.addEventListener("keydown", event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const fromRow = event.target.closest(".lineup-row");
      select(current + (event.key === "ArrowLeft" ? -1 : 1));
      if (fromRow) rows.querySelector('[aria-current="true"]')?.focus();
    });
    select(current, false);
  }

  return { mount };
})();
