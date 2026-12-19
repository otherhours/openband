/* Chronological outlet stream for followed publications. */
window.OpenbandFollowing = (() => {
  "use strict";

  const dateFormat = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  let cachedEdition;
  let cachedFeed;
  let activeOutlet = "all";

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    return element;
  }

  function normalizedUrl(value) {
    try {
      const url = new URL(value);
      if (!["http:", "https:"].includes(url.protocol)) return "";
      return url.origin + url.pathname.replace(/\/$/, "") + url.search;
    } catch (_) {
      return "";
    }
  }

  async function loadFeed(edition) {
    if (!cachedFeed || cachedEdition !== edition) {
      cachedEdition = edition;
      cachedFeed = fetch("/api/public/following", {
        credentials: "omit",
        mode: "same-origin",
        redirect: "error",
      }).then(async response => {
        if (!response.ok) throw new Error("The following feed is being prepared. Try again shortly.");
        const data = await response.json();
        window.OpenbandLocal?.validatePublic("following", data);
        return data;
      }).catch(error => {
        if (cachedEdition === edition) cachedFeed = null;
        throw error;
      });
    }
    return cachedFeed;
  }

  function storyIndex(stories) {
    const map = new Map();
    for (const story of stories || []) {
      for (const article of story.articles || []) {
        const key = normalizedUrl(article.url);
        if (key && !map.has(key)) map.set(key, story);
      }
    }
    return map;
  }

  async function mount(root, { edition, sources = [], stories = [], local } = {}) {
    const section = node("section", "following");
    const header = node("header", "following-head");
    const titleGroup = node("div", "following-title-group");
    titleGroup.append(
      node("h1", "page-title", "Following"),
      node("p", "following-deck", "Every recent headline from outlets you follow, in chronological order."),
    );
    const manage = node("a", "following-manage", "Manage outlets");
    manage.href = "#personalization";
    header.append(titleGroup, manage);

    const status = node("p", "empty", "Loading outlet feeds…");
    const body = node("div", "following-body");
    body.append(status);
    section.append(header, body);
    root.replaceChildren(section);

    let feed;
    try {
      feed = await loadFeed(edition);
    } catch (error) {
      if (!section.isConnected) return;
      body.replaceChildren(node("p", "empty", error.message || "Couldn’t load the following feed."));
      return;
    }
    if (!section.isConnected) return;

    const available = sources.map(source => source.name).sort((a, b) => a.localeCompare(b));
    const storyByUrl = storyIndex(stories);

    function followedNames() {
      return (local?.get("publishers") || []).slice().sort((a, b) => a.localeCompare(b));
    }

    function setFollow(name, on) {
      const current = local?.get("publishers") || [];
      const next = on
        ? [...new Set([...current, name])]
        : current.filter(item => item !== name);
      local?.change([["publishers", next]]);
      if (!on && activeOutlet === name) activeOutlet = "all";
      render();
    }

    function renderPicker(target, names) {
      const picker = node("div", "following-picker");
      picker.append(node("h2", "following-subhead", names.length ? "Follow another outlet" : "Pick outlets to follow"));
      const search = node("input", "search");
      search.type = "search";
      search.placeholder = "Search outlets (e.g. Semafor, The Atlantic, WSJ)…";
      search.setAttribute("aria-label", search.placeholder);
      const grid = node("div", "following-choices");

      function paintChoices() {
        const query = search.value.trim().toLowerCase();
        const chosen = new Set(followedNames().map(name => name.toLowerCase()));
        const matches = available.filter(name => !query || name.toLowerCase().includes(query)).slice(0, query ? 30 : 12);
        grid.replaceChildren();
        if (!matches.length) {
          grid.append(node("p", "following-note", "No outlets match your search."));
          return;
        }
        for (const name of matches) {
          const on = chosen.has(name.toLowerCase());
          const btn = node("button", "choice", name);
          btn.type = "button";
          btn.setAttribute("aria-pressed", String(on));
          btn.addEventListener("click", () => setFollow(name, !on));
          grid.append(btn);
        }
      }

      search.addEventListener("input", paintChoices);
      paintChoices();
      picker.append(search, grid);
      target.append(picker);
    }

    function render() {
      const followed = followedNames();
      const followedSet = new Set(followed.map(name => name.toLowerCase()));
      if (activeOutlet !== "all" && !followedSet.has(activeOutlet.toLowerCase())) {
        activeOutlet = "all";
      }

      body.replaceChildren();
      if (!followed.length) {
        body.append(node("p", "following-intro", "Choose outlets below to build a chronological feed with nothing filtered out."));
        renderPicker(body, followed);
        return;
      }

      const filters = node("div", "following-filters");
      filters.setAttribute("role", "group");
      filters.setAttribute("aria-label", "Filter followed outlets");
      for (const name of ["all", ...followed]) {
        const btn = node("button", "choice", name === "all" ? "All followed" : name);
        btn.type = "button";
        btn.setAttribute("aria-pressed", String(activeOutlet === name));
        btn.addEventListener("click", () => {
          activeOutlet = name;
          render();
        });
        filters.append(btn);
      }
      body.append(filters);

      const items = (feed.items || []).filter(item => {
        const source = (item.source || "").toLowerCase();
        if (!followedSet.has(source)) return false;
        return activeOutlet === "all" || source === activeOutlet.toLowerCase();
      });

      if (!items.length) {
        body.append(node("p", "empty", "No recent headlines from the selected outlets in this edition."));
      } else {
        const list = node("ol", "following-list");
        for (const item of items) {
          const row = node("li", "following-item");
          const meta = node("div", "following-meta");
          meta.append(node("span", "following-source", item.source));
          if (item.published && Number.isFinite(Date.parse(item.published))) {
            const time = node("time", "following-date", dateFormat.format(new Date(item.published)));
            time.dateTime = item.published;
            meta.append(time);
          }
          const link = node("a", "following-title", item.title);
          link.href = item.url;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.addEventListener("click", () => local?.signal(item, { opened: true }));

          const actions = node("div", "following-actions");
          if (window.OpenbandSaves) actions.append(window.OpenbandSaves.button(item));
          const cluster = storyByUrl.get(normalizedUrl(item.url));
          if (cluster && cluster.outlet_count >= 2) {
            const compare = node("a", "following-compare", `Compare ${cluster.outlet_count} outlets`);
            compare.href = "#compare/" + encodeURIComponent(cluster.id);
            actions.append(compare);
          }

          row.append(meta, link, actions);
          list.append(row);
        }
        body.append(list);
      }

      const more = node("details", "following-more");
      more.append(node("summary", "", "Add or remove outlets"));
      renderPicker(more, followed);
      body.append(more);
    }

    render();
  }

  return { mount, loadFeed };
})();
