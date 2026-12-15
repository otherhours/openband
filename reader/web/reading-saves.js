/* Public bookmarks live in IndexedDB. Owner bookmarks use the authenticated API. Portable editions
   keep one item per key so updates from two tabs don't overwrite one another. */
window.OpenbandSaves = (() => {
  "use strict";
  const localPrefix = "openband.illustrated.saved.v1.";
  const customPrefix = "openband.illustrated.saved-search.v1.";
  const hexDigits = "0123456789abcdef";
  const idCharacters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";
  let items = new Map();
  const pending = new Set();
  let mode;
  let ready = false;
  let loading;
  let list;
  let channel;
  let edition;
  let savedQuery = "";

  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    return element;
  }

  function validId(id) {
    return typeof id === "string" && id.length > 0 && id.length <= 80 &&
      [...id].every(character => idCharacters.includes(character));
  }

  function deviceOnly(id) {
    // User-added search results have shorter, locally generated IDs. The
    // production publisher never receives these browser-specific stories.
    return mode !== "hosted" || (id.startsWith("q") && id.length >= 2 && id.length <= 9 &&
      [...id.slice(1)].every(character => hexDigits.includes(character)));
  }

  function prefix() {
    return mode === "hosted" ? customPrefix : localPrefix;
  }

  function summary(item) {
    return {
      id: item.id, title: item.title,
      source: item.title_source || item.source || "",
      kind: item.kind || (item.title_source || item.outlet_count != null || Array.isArray(item.articles) ? "story" : "article"),
    };
  }

  async function accountRequest(path, options) {
    const response = await fetch(path, { mode: "same-origin", credentials: "same-origin", redirect: "error", cache: "no-store", ...options });
    if (response.status === 401) {
      items.clear();
      location.search = "?signin=1";
    }
    return response;
  }

  function localRecord(id) {
    if (mode === "public") return window.OpenbandLocal.get("save:" + id);
    return JSON.parse(localStorage.getItem(prefix() + id));
  }

  async function load() {
    if (loading) return loading;
    loading = (async () => {
      let remote = [];
      if (mode === "hosted") {
        const response = await accountRequest("/api/reader/saved");
        if (!response.ok) throw new Error("Couldn’t load saved items.");
        remote = await response.json();
      }
      const local = mode === "public" ? window.OpenbandLocal.saved() : [];
      if (mode !== "public") {
        try {
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (!key?.startsWith(prefix())) continue;
            const id = key.slice(prefix().length);
            if (!validId(id) || !deviceOnly(id)) continue;
            try {
              const record = localRecord(id);
              if (record?.item?.id === id) local.push(record);
            } catch { /* Skip an invalid entry while retaining the other bookmarks. */ }
          }
        } catch { /* Some portable editions disable local storage. */ }
      }
      items.clear();
      for (const record of local.sort((a, b) => b.saved - a.saved)) items.set(record.item.id, summary(record.item));
      for (const item of remote) items.set(item.id, item);
      ready = true;
      refresh();
    })().finally(() => { loading = undefined; });
    return loading;
  }

  function init(currentMode) {
    mode = currentMode;
    if (typeof BroadcastChannel === "function" && mode === "hosted") {
      try {
        channel = new BroadcastChannel("openband.reader-changes");
        channel.addEventListener("message", event => {
          if (event.data === "reader/saved") load().catch(() => {});
        });
      } catch { /* A restricted browser can disable cross-tab updates. */ }
    }
    if (mode === "public") window.addEventListener("openband:saves", () => load());
    else window.addEventListener("storage", event => {
      if (!event.key || event.key.startsWith(prefix())) load().catch(() => {});
    });
    return load().catch(() => {}); // A failed bookmark read must never block the edition.
  }

  function updateButton(control) {
    const id = control.dataset.readingSave;
    const kind = control.dataset.kind;
    const marked = items.has(id);
    control.disabled = pending.has(id);
    control.textContent = marked ? (control.dataset.remove ? "Remove" : "Saved") : "Save";
    control.setAttribute("aria-pressed", String(marked));
    const label = (marked ? "Remove saved " : "Save ") + kind;
    control.setAttribute("aria-label", label);
    control.title = mode === "hosted" && deviceOnly(id) ? label + " on this device" : label;
  }

  function refresh() {
    for (const control of document.querySelectorAll("[data-reading-save]")) updateButton(control);
    if (list?.isConnected) renderList();
  }

  function button(item, getItem) {
    const control = node("button", "", "btn ghost reading-save");
    control.type = "button";
    control.dataset.readingSave = item.id;
    control.dataset.kind = summary(item).kind;
    if (!validId(item.id)) {
      control.hidden = true;
      return control;
    }
    updateButton(control);
    control.addEventListener("click", async () => {
      const id = item.id;
      if (pending.has(id)) return;
      pending.add(id);
      updateButton(control);
      let failure;
      try {
        if (!ready) await load();
        const saving = !items.has(id);
        const fromList = list?.contains(control);
        const nextFocus = fromList && !saving
          ? control.closest("article")?.nextElementSibling?.querySelector("a")?.getAttribute("href")
          : null;
        if (mode === "public") {
          const detail = saving ? (getItem ? await getItem() : item) : localRecord(id)?.item;
          if (!detail || detail.id !== id) throw Error("Missing saved item.");
          await window.OpenbandLocal.save(detail, saving);
        } else if (deviceOnly(id)) {
          if (saving) {
            const detail = getItem ? await getItem() : item;
            if (!detail || detail.id !== id) throw new Error("The item could not be loaded.");
            localStorage.setItem(prefix() + id, JSON.stringify({ item: detail, saved: Date.now() }));
          } else {
            localStorage.removeItem(prefix() + id);
          }
        } else {
          const response = await accountRequest("/api/reader/saved", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id, value: saving }),
          });
          if (!response.ok) {
            if (response.status === 404) throw new Error("This item is no longer in the published edition.");
            throw new Error("Couldn’t update your saved items.");
          }
        }
        items.delete(id);
        if (saving) {
          items = new Map([[id, summary(item)], ...items]);
        }
        if (mode === "hosted" && !deviceOnly(id)) channel?.postMessage("reader/saved");
        if (list?.isConnected) renderList();
        if (fromList) {
          const links = [...list.querySelectorAll("article:not([hidden]) h2 a")];
          (links.find(link => link.getAttribute("href") === nextFocus) || links[0] || list.querySelector("input") || list.querySelector("h1"))?.focus();
        }
      } catch (error) {
        failure = error?.name === "QuotaExceededError" ? "This device’s bookmark storage is full." :
          "Couldn’t update this bookmark. Try again.";
        if (error?.message === "This item is no longer in the published edition.") failure = error.message;
      } finally {
        pending.delete(id);
        for (const other of document.querySelectorAll("[data-reading-save]")) updateButton(other);
      }
      let feedback = control.nextElementSibling;
      if (!feedback?.classList.contains("reading-save-status")) {
        if (!failure) return;
        feedback = node("span", "", "reading-save-status");
        feedback.setAttribute("role", "status");
        control.after(feedback);
      }
      feedback.textContent = failure || "";
    });
    return control;
  }

  function changesPanel({story, matches, revisions, additions}) {
    const details = node("details", "", "saved-changes");
    const counts = [];
    if (revisions.length) counts.push(revisions.length + (revisions.length === 1 ? " headline changed" : " headlines changed"));
    if (additions.length) counts.push(additions.length + (additions.length === 1 ? " additional outlet" : " additional outlets"));
    details.append(node("summary", counts.join(" · ")));
    const content = node("div", "", "saved-delta");
    for (const {before, after} of revisions) {
      const comparison = node("section");
      comparison.append(node("h3", after.source));
      const pair = node("dl");
      for (const [label, article] of [["When saved", before], ["Current edition", after]]) {
        const column = node("div");
        column.append(node("dt", label), node("dd", article.title));
        pair.append(column);
      }
      comparison.append(pair);
      content.append(comparison);
    }
    if (additions.length) {
      const outlets = node("section");
      outlets.append(node("h3", "Also covering this story"));
      for (const article of additions) {
        const item = node("p", "", "saved-addition");
        item.append(node("strong", article.source), " · " + article.title);
        outlets.append(item);
      }
      content.append(outlets);
    }
    const link = node("a", "Compare current coverage");
    link.href = "#compare/" + encodeURIComponent(story.id);
    content.append(node("p", "Matched " + matches + " publisher links in both versions. Feed changes can affect which outlets appear.", "saved-evidence"), link);
    details.append(content);
    return details;
  }

  // A slow edition must never delay local reading or replace a focused title.
  function updateChanges() {
    if (!edition || !list?.isConnected) return;
    const changesFor = window.OpenbandCoverage.savedChanges(edition);
    for (const row of list.querySelectorAll("[data-saved-story]")) {
      const record = localRecord(row.dataset.savedStory);
      const changes = record && changesFor(record);
      const previous = row.querySelector(".saved-changes");
      const focused = previous?.contains(document.activeElement) && document.activeElement;
      const panel = changes && changesPanel(changes);
      if (panel) {
        panel.open = previous?.open || false;
        row.append(panel);
      }
      previous?.remove();
      if (focused) {
        const next = panel?.querySelector(focused.matches("a") ? "a" : "summary");
        (next || row.querySelector("h2 a")).focus({preventScroll:true});
      }
    }
  }

  function setEdition(bundle) {
    if (mode !== "public") return;
    edition = bundle;
    updateChanges();
  }

  function savedSearch(section) {
    const controls = node("div", "", "saved-search");
    const input = node("input", "", "search");
    input.type = "search";
    input.placeholder = "Search saved headlines and outlets";
    input.setAttribute("aria-label", input.placeholder);
    input.value = savedQuery;
    const clear = node("button", "Clear", "btn ghost");
    clear.type = "button";
    const count = node("span", "", "result-count");
    count.setAttribute("role", "status");
    controls.append(input, clear, count);
    section.append(controls);

    function filter() {
      savedQuery = input.value;
      const query = savedQuery.trim().toLowerCase();
      clear.hidden = !savedQuery;
      let matches = 0;
      for (const row of section.querySelectorAll(".saved-reading-row")) {
        row.hidden = !row.dataset.search.includes(query);
        if (!row.hidden) matches++;
      }
      count.textContent = !matches ? "No saved items match" :
        query ? matches + " of " + items.size : items.size + " saved";
    }
    input.addEventListener("input", filter);
    clear.addEventListener("click", () => {
      input.value = "";
      filter();
      input.focus();
    });
    return filter;
  }

  function renderList() {
    if (!list) return;
    const heading = node("h1", "Saved", "page-title");
    heading.tabIndex = -1;
    list.replaceChildren(heading);
    let filter;
    if (!items.size) savedQuery = "";
    if (mode === "public" && items.size) {
      list.append(node("p", "Stories open as you saved them. Look below each title for changes in the current edition.", "saved-intro"));
      filter = savedSearch(list);
    }
    if (!items.size) list.append(node("p", "Stories and articles you save will appear here.", "empty"));
    for (const item of items.values()) {
      const row = node("article", "", "story-line saved-reading-row");
      const meta = node("p", item.source || (item.kind === "article" ? "Deep read" : "Story"), "headline-meta");
      const title = node("h2");
      const link = node("a", item.title);
      link.href = (item.kind === "article" ? "#read/" : "#story/") + encodeURIComponent(item.id);
      const control = button(item);
      if (mode === "public") {
        row.dataset.search = [item.title, item.source].join(" ").toLowerCase();
        const {saved} = localRecord(item.id);
        const date = new Date(saved);
        if (Number.isFinite(date.getTime())) {
          const stamp = node("time", "Saved " + date.toLocaleDateString("en-US", {month:"short", day:"numeric", year:"numeric"}));
          stamp.dateTime = date.toISOString();
          meta.append(stamp);
        }
        control.dataset.remove = "true";
        updateButton(control);
        if (item.kind === "story") {
          row.dataset.savedStory = item.id;
          link.href = "#snapshot/" + encodeURIComponent(item.id);
        }
      }
      if (mode === "public" && item.kind === "article") {
        const article = localRecord(item.id).item;
        link.href = article.url;
        link.rel = "noopener noreferrer";
        link.target = "_blank";
        link.addEventListener("click", () => window.OpenbandLocal.signal(article, {opened: true}));
      }
      title.append(link);
      row.append(meta, title, control);
      list.append(row);
    }
    filter?.();
    if (mode === "public") updateChanges();
    if (mode === "hosted") {
      const archive = node("a", "Earlier saved articles", "desk-link");
      archive.href = "/app?page=saved";
      list.append(archive);
    }
  }

  async function mount(root) {
    const section = node("section");
    if (mode === "public") section.className = "saved-shelf";
    list = section;
    root.replaceChildren(section);
    if (ready) renderList();
    else section.append(node("p", "Loading saved items…", "empty"));
    try {
      await load();
    } catch {
      if (!section.isConnected || list !== section) return;
      const retry = node("button", "Retry", "btn");
      retry.type = "button";
      retry.addEventListener("click", () => mount(root));
      section.replaceChildren(node("h1", "Saved", "page-title"), node("p", "Couldn’t load saved items.", "empty"), retry);
    }
  }

  async function story(id) {
    if (!validId(id)) return null;
    if (deviceOnly(id)) {
      try { return localRecord(id)?.item || null; } catch { return null; }
    }
    const response = await accountRequest("/api/reader/saved/" + encodeURIComponent(id));
    if (response.status === 404) return null;
    if (!response.ok) throw new Error("Couldn’t load the saved item.");
    return response.json();
  }

  return { init, button, mount, story, setEdition };
})();
