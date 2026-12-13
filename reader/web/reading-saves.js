/* Hosted bookmarks belong to the signed-in reader. Portable and local editions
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
  let revision = 0;
  let list;
  let channel;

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
    return JSON.parse(localStorage.getItem(prefix() + id));
  }

  function invalidate() {
    revision++;
    load().catch(() => {});
  }

  async function load() {
    if (loading) return loading;
    loading = Promise.resolve().then(async () => {
      try {
        let remote = [];
        if (mode === "hosted") {
          // Only apply a snapshot if no local acknowledgement or remote
          // notification landed during the request. Coalesce bursts of changes.
          let started;
          do {
            started = revision;
            const response = await accountRequest("/api/reader/saved");
            if (!response.ok) throw new Error("Couldn’t load saved items.");
            remote = await response.json();
          } while (started !== revision);
        }
        applySnapshot(remote);
      } finally {
        loading = undefined;
      }
    });
    return loading;
  }

  function applySnapshot(remote) {
    const local = [];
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
    items.clear();
    for (const record of local.sort((a, b) => b.saved - a.saved)) items.set(record.item.id, summary(record.item));
    for (const item of remote) items.set(item.id, item);
    ready = true;
    refresh();
  }

  function init(currentMode) {
    mode = currentMode;
    if (typeof BroadcastChannel === "function" && mode === "hosted") {
      try {
        channel = new BroadcastChannel("openband.reader-changes");
        channel.addEventListener("message", event => {
          if (event.data === "reader/saved") invalidate();
        });
      } catch { /* A restricted browser can disable cross-tab updates. */ }
    }
    window.addEventListener("storage", event => {
      if (!event.key || event.key.startsWith(prefix())) invalidate();
    });
    return load().catch(() => {}); // A failed bookmark read must never block the edition.
  }

  function updateButton(control) {
    const id = control.dataset.readingSave;
    const kind = control.dataset.kind;
    const marked = items.has(id);
    control.disabled = pending.has(id);
    control.textContent = marked ? "Saved" : "Save";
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
        if (deviceOnly(id)) {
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
        revision++;
        items.delete(id);
        if (saving) {
          items = new Map([[id, summary(item)], ...items]);
        }
        if (mode === "hosted" && !deviceOnly(id)) channel?.postMessage("reader/saved");
        if (list?.isConnected) renderList();
        if (fromList) {
          const links = [...list.querySelectorAll("article a")];
          (links.find(link => link.getAttribute("href") === nextFocus) || links[0] || list.querySelector("h1"))?.focus();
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

  function renderList() {
    if (!list) return;
    const heading = node("h1", "Saved", "page-title");
    heading.tabIndex = -1;
    list.replaceChildren(heading);
    if (!items.size) list.append(node("p", "Stories and articles you save will appear here.", "empty"));
    for (const item of items.values()) {
      const row = node("article", "", "story-line saved-reading-row");
      const meta = node("p", item.source || (item.kind === "article" ? "Deep read" : "Story"), "headline-meta");
      const title = node("h2");
      const link = node("a", item.title);
      link.href = (item.kind === "article" ? "#read/" : "#story/") + encodeURIComponent(item.id);
      title.append(link);
      row.append(meta, title, button(item));
      list.append(row);
    }
    if (mode === "hosted") {
      const archive = node("a", "Earlier saved articles", "desk-link");
      archive.href = "/app?page=saved";
      list.append(archive);
    }
  }

  async function mount(root) {
    const section = node("section");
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

  return { init, button, mount, story };
})();
