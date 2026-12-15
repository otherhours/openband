/* Openband's creator feed. The embedded snapshot also works without a server. */
(() => {
  "use strict";
  const channelId = /^UC[\w-]{22}$/;
  const videoId = /^[\w-]{11}$/;
  const settingsKey = "openband.watch.creators.v1";
  const pageSize = 8;
  let publishedEdition, publishedWatch;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function button(label, handler, className = "") {
    const node = element("button", className, label);
    node.type = "button";
    node.addEventListener("click", handler);
    return node;
  }

  async function json(url) {
    const response = await fetch(url, { credentials: window.OpenbandLocal ? "omit" : "same-origin", mode: "same-origin", redirect: "error" });
    if (response.status === 401 && !window.OpenbandLocal && document.documentElement.hasAttribute("data-hosted")) location.search = "?signin=1";
    if (!response.ok) throw new Error("Feed unavailable");
    return response.json();
  }

  function loadPublishedWatch(edition) {
    if (!publishedWatch || publishedEdition !== edition) {
      publishedEdition = edition;
      publishedWatch = json(window.OpenbandLocal ? "/api/public/watch" : "/api/reader/watch").then(data => {
        window.OpenbandLocal?.validatePublic("watch", data);
        return data;
      }).catch(error => {
        if (publishedEdition === edition) publishedWatch = null;
        throw error;
      });
    }
    return publishedWatch;
  }

  function readSettings() {
    if (window.OpenbandLocal) return window.OpenbandLocal.get("creators") ?? null;
    try {
      const value = JSON.parse(localStorage.getItem(settingsKey));
      if (Array.isArray(value)) return value.filter(c => c && channelId.test(c.id) && typeof c.name === "string");
    } catch (_) { /* Private browsing may disable persistent settings. */ }
    return null;
  }

  function getReference(input) {
    let ref = input.trim();
    if (/^(?:www\.|m\.)?youtube\.com\//i.test(ref)) ref = "https://" + ref;
    if (/^https:\/\//i.test(ref)) {
      try {
        const url = new URL(ref);
        if (!["www.youtube.com", "youtube.com", "m.youtube.com"].includes(url.hostname) || url.port || url.username || url.password) return "";
        ref = decodeURIComponent(url.pathname).replace(/\/(?:videos|shorts|streams|featured)\/?$/, "").replace(/\/$/, "").replace(/^\/channel\/|^\//, "");
      } catch (_) { return ""; }
    }
    return channelId.test(ref) || /^@[\p{L}\p{M}\p{N}_.·-]{1,40}$/u.test(ref) ? ref : "";
  }

  function duration(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0) return "";
    const parts = [Math.floor(seconds / 60) % 60, Math.floor(seconds % 60)];
    if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600));
    return parts.map((n, i) => i ? String(n).padStart(2, "0") : String(n)).join(":");
  }

  function thumbnail(video) {
    const fallback = "https://i.ytimg.com/vi/" + video.id + "/hqdefault.jpg";
    const src = video.thumbnail || fallback;
    if (document.documentElement.hasAttribute("data-hosted") && src.startsWith("watch-art/")) return fallback;
    if (/^data:image\/(?:webp|png|jpeg);base64,/i.test(src)) return src;
    try {
      const url = new URL(src, document.baseURI);
      if (url.origin === location.origin || (url.protocol === "https:" && url.hostname === "i.ytimg.com")) return url.href;
    } catch (_) { /* Malformed artwork can be recovered from the video ID. */ }
    return fallback;
  }

  function showVideo(event, video, container = event.currentTarget.parentElement) {
    if (!videoId.test(video.id) || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.button !== 0 || location.protocol === "file:" || typeof window.HTMLDialogElement?.prototype.showModal !== "function") return;
    event.preventDefault();
    const dialog = element("dialog", "ob-player");
    dialog.setAttribute("aria-label", video.title);
    const top = element("header", "ob-player-head");
    const close = button("Close", () => dialog.close(), "btn ghost");
    top.append(element("h3", "", video.title), close);
    const frame = element("iframe");
    frame.title = video.title;
    frame.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    frame.allowFullscreen = true;
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    frame.src = "https://www.youtube-nocookie.com/embed/" + video.id + "?autoplay=1";
    const external = element("a", "ob-youtube-link", "Watch on YouTube ↗");
    external.href = "https://www.youtube.com/watch?v=" + video.id;
    external.target = "_blank";
    external.rel = "noopener";
    dialog.append(top, frame, external);
    container.append(dialog);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    dialog.addEventListener("click", e => { if (e.target === dialog) dialog.close(); });
    dialog.showModal();
    close.focus();
  }

  function mount(root, options = {}) {
    const hosted = options.hosted === true;
    const staticFeed = options.static ?? Boolean(window.OpenbandStatic || window.OpenbandWatchSnapshot || location.protocol === "file:" || location.hostname.endsWith(".github.io"));
    const section = element("section", "ob-watch");
    root.replaceChildren(section);
    const heading = element("header", "ob-watch-head");
    const title = element("h1", "", "Latest uploads");
    const controls = element("div", "ob-watch-tools");
    const filter = element("select", "ob-watch-filter");
    filter.setAttribute("aria-label", "Filter uploads by creator");
    const manage = button("Manage creators", () => {
      editor.hidden = !editor.hidden;
      manage.setAttribute("aria-expanded", String(!editor.hidden));
      if (!editor.hidden) (window.OpenbandLocal ? followed.firstElementChild : input)?.focus();
    }, "btn ghost");
    manage.setAttribute("aria-expanded", "false");
    controls.append(filter, manage);
    heading.append(title, controls);

    const editor = element("section", "ob-creator-editor");
    editor.setAttribute("aria-label", "Manage creators");
    editor.hidden = true;
    const followed = element("div", "ob-creator-list");
    const form = element("form", "ob-creator-form");
    const input = element("input");
    input.type = "text";
    input.placeholder = "YouTube @handle or channel URL";
    input.setAttribute("aria-label", "Creator to follow");
    input.autocomplete = "off";
    const add = element("button", "btn", "Follow");
    add.type = "submit";
    form.append(input, add);
    const message = element("p", "ob-watch-note");
    message.setAttribute("role", "status");
    if (window.OpenbandLocal) form.hidden = true;
    editor.append(followed, form, message);

    const network = element("p", "ob-watch-note");
    network.setAttribute("role", "status");
    const list = element("div", "ob-watch-feed");
    const pager = element("nav", "ob-watch-pages");
    pager.setAttribute("aria-label", "Video pages");
    const audit = element("div");
    section.append(heading, editor, network, list, pager, audit);

    let preferences = readSettings();
    let source = [];
    let uploads = new Map();
    let page = 0;
    let request = 0;
    let defaultChannels = new Set();
    let ready = false;
    const channelOrder = () => (preferences ?? source).filter(c => c.enabled !== false);

    function save() {
      if (window.OpenbandLocal) {
        return window.OpenbandLocal.set("creators", preferences.map(c => ({...c, enabled: c.enabled !== false})));
      }
      try { localStorage.setItem(settingsKey, JSON.stringify(preferences)); } catch (_) { /* Per-tab follows remain usable. */ }
    }

    function catalog() {
      const known = new Map(source.map(c => [c.id, c]));
      for (const c of preferences || []) known.set(c.id, { ...known.get(c.id), ...c });
      return [...known.values()];
    }

    async function changeFollows(channel, enabled) {
      const id = channel.id;
      preferences = catalog().map(c => c.id === id ? { ...c, enabled } : c);
      if (!preferences.some(c => c.id === id)) preferences.push({ ...channel, enabled });
      page = 0;
      await save();
      window.dispatchEvent(new Event("openband:creators-changed"));
      render();
      refresh();
    }

    function renderSettings() {
      const active = new Set(channelOrder().map(c => c.id));
      const value = filter.value;
      filter.replaceChildren(new Option("All creators", ""));
      followed.replaceChildren();
      for (const c of catalog()) {
        const on = active.has(c.id);
        if (on) filter.add(new Option(c.name, c.id));
        const b = button((on ? "✓ " : "+ ") + c.name, async () => {
          b.disabled = true;
          await changeFollows(c, !on);
          [...followed.children].find(child => child.dataset.creator === c.id)?.focus();
        }, "ob-creator-toggle");
        b.dataset.creator = c.id;
        b.setAttribute("aria-label", (on ? "Unfollow " : "Follow ") + c.name);
        b.setAttribute("aria-pressed", String(on));
        followed.append(b);
      }
      filter.value = active.has(value) ? value : "";
      filter.disabled = active.size === 0;
    }

    const local = window.OpenbandLocal;
    let decisions = new Map();
    function tile(video, index, names) {
      const link = element("a", index === 0 ? "ob-video ob-video-lead" : "ob-video");
      link.href = "https://www.youtube.com/watch?v=" + video.id;
      link.target = "_blank";
      link.rel = "noopener";
      link.addEventListener("click", event => showVideo(event, video, section));
      const decision = decisions.get(video.id);
      const compact = decision?.depth === "Title only";
      const image = element("div", "ob-video-art");
      const img = element("img");
      img.alt = "";
      img.loading = index < 2 ? "eager" : "lazy";
      if (!compact) img.src = thumbnail(video);
      img.addEventListener("error", () => { img.hidden = true; }, { once: true });
      image.append(img);
      const time = duration(video.duration_seconds);
      if (time) image.append(element("span", "ob-video-length", time));
      const copy = element("div", "ob-video-copy");
      const published = new Date(video.published);
      const date = element("time", "", published.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }));
      date.dateTime = video.published;
      const meta = element("p", "ob-video-meta");
      meta.append(element("span", "", names.get(video.channel_id)), date);
      copy.append(meta, element(index === 0 ? "h2" : "h3", "", video.title));
      if (index === 0 && !compact) copy.append(element("span", "ob-video-play", "Watch video"));
      if (compact) {
        link.classList.add("video-compact");
        if (time) meta.append(element("span", "", time));
      } else link.append(image);
      link.append(copy);
      if (!decision) return link;
      const wrap = element("article", "video-pick");
      const note = [decision.depth, !time && "Length unknown", decision.reason].filter(Boolean).join(" · ");
      link.addEventListener("click", () => local.signal(decision.item, { opened: true }));
      wrap.append(link, element("p", "pick-reason", note), local.feedback(decision.item, () => {
        renderFeed();
        title.tabIndex = -1;
        title.focus();
      }));
      return wrap;
    }

    function renderFeed() {
      const names = new Map(channelOrder().map(c => [c.id, c.name]));
      let items = [...uploads.values()].filter(v => names.has(v.channel_id) && (!filter.value || filter.value === v.channel_id))
        .sort((a, b) => Date.parse(b.published) - Date.parse(a.published) || b.id.localeCompare(a.id));
      audit.replaceChildren();
      decisions = new Map();
      let removed = 0;
      if (local?.enabled()) {
        const rows = local.filterMedia(items.map(v => local.videoItem(v, names.get(v.channel_id))));
        const omitted = [];
        rows.forEach(row => {
          if (row.excluded) omitted.push(row);
          else decisions.set(row.item.videoId, row);
        });
        removed = omitted.length;
        audit.append(local.omissions(omitted, "Filtered videos"));
        items = items.filter(v => decisions.has(v.id)).sort((a, b) =>
          decisions.get(b.id).priority - decisions.get(a.id).priority);
        title.textContent = items.some(v => decisions.get(v.id).priority) ? "Watch for you" : "Latest uploads";
      }
      const last = Math.max(0, Math.ceil(items.length / pageSize) - 1);
      page = Math.min(page, last);
      const visible = items.slice(page * pageSize, (page + 1) * pageSize);
      list.replaceChildren();
      if (visible.length) {
        list.append(tile(visible[0], 0, names));
        if (visible.length > 1) {
          const queue = element("section", "ob-watch-queue");
          queue.append(element("h2", "ob-watch-queue-title", "More uploads"));
          visible.slice(1).forEach((video, index) => queue.append(tile(video, index + 1, names)));
          list.append(queue);
        }
      } else {
        list.append(element("p", "ob-watch-empty", !ready ? "Loading videos…" : removed ? "All videos are filtered. Review them below or change your preferences." : !names.size ? "Follow a creator to see their uploads here." : "No videos available from these creators yet."));
      }
      pager.replaceChildren();
      if (!last) return;
      const turn = delta => {
        page += delta;
        renderFeed();
        list.querySelector("a")?.focus();
      };
      const previous = button("Previous", () => turn(-1), "btn ghost");
      const next = button("Next", () => turn(1), "btn ghost");
      previous.disabled = page === 0;
      next.disabled = page === last;
      pager.append(previous, element("span", "", (page + 1) + " of " + (last + 1)), next);
    }

    function render() {
      renderSettings();
      renderFeed();
    }

    function mergeChannels(rows) {
      for (const row of rows) {
        if (!row || !channelId.test(row.id) || !row.name) continue;
        const old = source.find(c => c.id === row.id);
        if (old) Object.assign(old, { name: row.name, handle: row.handle || old.handle });
        else source.push({ id: row.id, name: row.name, handle: row.handle });
      }
    }

    function accept(data, live = false) {
      if (!Array.isArray(data?.channels) || !Array.isArray(data?.videos)) throw new Error("Missing feed");
      mergeChannels(data.channels);
      if (local && data.stale_channels?.length) {
        const stale = data.channels.filter(c => data.stale_channels.includes(c.id)).map(c => c.name);
        network.textContent = "Showing saved uploads for " + stale.join(", ") + ".";
      }
      const fresh = new Set(data.channels.map(c => c.id).filter(id => !(data.stale_channels || []).includes(id)));
      if (live) {
        const ids = new Set(data.videos.map(v => v.id));
        for (const v of uploads.values()) if (fresh.has(v.channel_id) && !ids.has(v.id)) uploads.delete(v.id);
      }
      for (const v of data.videos) {
        if (v && videoId.test(v.id) && channelId.test(v.channel_id) && v.title && Number.isFinite(Date.parse(v.published))) {
          const known = uploads.get(v.id);
          uploads.set(v.id, { ...v, thumbnail: known?.thumbnail || v.thumbnail, duration_seconds: v.duration_seconds ?? known?.duration_seconds });
        }
      }
      ready = true;
      render();
    }

    async function refresh() {
      const revision = ++request;
      if (staticFeed) return;
      // The published edition already contains uploads for the default creators.
      // Fetch only the additional channels this reader follows.
      const ids = channelOrder().map(c => c.id).filter(id => !defaultChannels.has(id));
      if (!ids.length && (hosted || preferences !== null)) { network.textContent = ""; return; }
      try {
        const stale = new Set();
        for (let offset = 0; offset < Math.max(1, ids.length); offset += 32) {
          const url = new URL(new Request(hosted ? "/api/reader/uploads" : "api/watch").url);
          if (ids.length) url.searchParams.set("channels", ids.slice(offset, offset + 32).join(","));
          const data = await json(url);
          if (revision !== request || root.firstElementChild !== section) return;
          accept(data, true);
          for (const id of data.stale_channels || []) stale.add(id);
        }
        const channels = catalog().filter(c => stale.has(c.id)).map(c => c.name);
        network.textContent = stale.size ? "Latest uploads unavailable for " + (channels.join(", ") || "some creators") + "." : "";
      } catch (_) {
        if (revision !== request || root.firstElementChild !== section) return;
        ready = true;
        network.textContent = uploads.size ? "Showing the saved feed. YouTube updates are unavailable." : "The upload feed is unavailable.";
        render();
      }
    }

    filter.addEventListener("change", () => { page = 0; renderFeed(); });
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const ref = getReference(input.value);
      if (!ref) { message.textContent = "Enter a YouTube @handle, channel ID, or channel URL."; input.focus(); return; }
      message.textContent = "";
      add.disabled = true;
      try {
        let channel = catalog().find(c => c.id === ref || c.handle?.toLowerCase() === ref.toLowerCase());
        if (!channel && !staticFeed) {
          const url = new URL(new Request(hosted ? "/api/reader/channels" : "api/watch/channel").url);
          url.searchParams.set("ref", ref);
          const result = await json(url);
          channel = hosted ? result.channel : result;
        }
        if (!channelId.test(channel?.id) || !channel.name) throw new Error("Missing channel");
        await changeFollows(channel, true);
        input.value = "";
        message.textContent = "Following " + channel.name + ".";
      } catch (_) {
        message.textContent = staticFeed ? "This edition includes the listed creators. Open the running app to follow someone new." : "Couldn’t find this creator. Check the channel URL and try again.";
      } finally { add.disabled = false; }
    });

    async function load() {
      render();
      try {
        const data = hosted || window.OpenbandLocal ? await loadPublishedWatch(options.edition) : window.OpenbandWatchSnapshot || await json("watch.json");
        if (root.firstElementChild !== section) return;
        accept(data);
        if (hosted) defaultChannels = new Set(data.channels.map(channel => channel.id));
      } catch (_) {
        if ((staticFeed || hosted) && root.firstElementChild === section) {
          ready = true;
          if (window.OpenbandLocal) {
            const retry = element("button", "choice", "Retry videos");
            retry.onclick = () => {
              ready = false;
              network.replaceChildren();
              load();
            };
            list.replaceChildren(element("p", "ob-watch-empty", "Videos are unavailable right now."), retry);
            return;
          }
          network.textContent = "The saved video edition is unavailable.";
          renderFeed();
          if (!preferences?.length) return;
        }
      }
      if (root.firstElementChild === section) await refresh();
    }
    return load();
  }
  // The related-story catalog uses the same published feed and creator preferences
  // as Watch. Requests for additional creators are batched once per catalog load.
  async function relatedFeed(options) {
    const feed = options.hosted || window.OpenbandLocal
      ? await loadPublishedWatch(options.edition)
      : window.OpenbandWatchSnapshot || await json(options.static ? "watch.json" : "api/watch");
    const followed = (readSettings() ?? feed.channels).filter(channel => channel.enabled !== false);
    const enabled = new Set(followed.map(channel => channel.id));
    const videos = new Map(feed.videos.filter(video => enabled.has(video.channel_id)).map(video => [video.id, video]));
    if (!options.static) {
      const preset = new Set(feed.channels.map(channel => channel.id));
      const extra = followed.map(channel => channel.id).filter(id => !preset.has(id));
      for (let i = 0; i < extra.length; i += 32) {
        const url = new URL(new Request(options.hosted ? "/api/reader/uploads" : "api/watch").url);
        url.searchParams.set("channels", extra.slice(i, i + 32).join(","));
        try {
          const uploads = await json(url);
          for (const video of uploads.videos) if (enabled.has(video.channel_id)) videos.set(video.id, video);
        } catch (_) { /* A creator outage leaves the published videos available. */ }
      }
    }
    return { videos: [...videos.values()].filter(video => videoId.test(video.id)), channels: followed };
  }

  window.addEventListener("storage", event => {
    if (event.key === settingsKey || event.key === null) window.dispatchEvent(new Event("openband:creators-changed"));
  });
  window.OpenbandWatch = { mount, relatedFeed, showVideo, duration };
})();
