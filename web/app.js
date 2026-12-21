/* Openband — minimal self-hosted client for rss-core (feeds -> clusters -> coverage -> sources). */
(() => {
  const BUCKETS = [
    { slug: "left", label: "Left" },
    { slug: "lean_left", label: "Lean Left" },
    { slug: "center", label: "Center" },
    { slug: "lean_right", label: "Lean Right" },
    { slug: "right", label: "Right" },
    { slug: "unrated", label: "Unrated" },
  ];

  const state = {
    tab: "clusters",
    sources: null,
    matrix: null,
    matrixLens: "all",
    matrixExpanded: null,
    matrixQuery: "",
    pollTimer: null,
  };

  const COMMON_WORDS = new Set(
    "a an the and as at be by for from has have in into is it its of on or that their to was will with".split(" "),
  );

  function detailWords(title) {
    const clean = String(title || "").normalize("NFKC").toLowerCase().replace(/[‘’]/g, "'");
    return new Set((clean.match(/[\p{L}\p{N}]+/gu) || []).filter((w) => !COMMON_WORDS.has(w)));
  }

  function distinctWordParts(title, leadTitle) {
    const other = detailWords(leadTitle);
    return String(title || "").split(/([\p{L}\p{N}]+)/u).map((text, idx) => ({
      text,
      distinct: idx % 2 === 1 && !COMMON_WORDS.has(text.toLowerCase()) && !other.has(text.toLowerCase()),
    }));
  }

  function shortSourceName(name) {
    const clean = String(name || "").replace(/^The\s+/i, "").trim();
    const parts = clean.split(/\s+/);
    if (parts.length >= 2 && clean.length > 7) {
      return parts.map((p) => p[0]).join("").slice(0, 4).toUpperCase();
    }
    return clean.slice(0, 6).toUpperCase();
  }

  const $ = (id) => document.getElementById(id);

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === "class") node.className = v;
        else if (k === "text") node.textContent = v;
        else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v === true ? "" : String(v));
      }
    }
    for (const child of children.flat()) {
      if (child == null || child === false) continue;
      node.append(typeof child === "string" ? document.createTextNode(child) : child);
    }
    return node;
  }

  function safeHref(url) {
    try {
      const parsed = new URL(url, location.href);
      return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
    } catch {
      return null;
    }
  }

  function relTime(iso) {
    if (!iso) return "";
    const mins = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (!Number.isFinite(mins)) return "";
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.round(mins / 60);
    if (hours < 48) return `${hours}h ago`;
    return `${Math.round(hours / 24)}d ago`;
  }

  function pct(n) {
    return `${Math.round((n || 0) * 100)}%`;
  }

  function setBanner(text, kind = "info") {
    const b = $("banner");
    if (!text) {
      b.hidden = true;
      b.textContent = "";
      return;
    }
    b.hidden = false;
    b.className = `banner ${kind}`;
    b.textContent = text;
  }

  function biasBar(bar, total) {
    const denom = total || Object.values(bar || {}).reduce((a, b) => a + b, 0) || 1;
    const track = el("div", { class: "biasbar", role: "img", "aria-label": "Coverage distribution" });
    for (const { slug, label } of BUCKETS) {
      const count = (bar && bar[slug]) || 0;
      if (!count) continue;
      track.append(el("span", {
        class: `seg-${slug}`,
        style: `width:${(count / denom) * 100}%`,
        title: `${label}: ${count}`,
      }));
    }
    return track;
  }

  function biasLegend(bar) {
    return el("div", { class: "biaslegend" },
      BUCKETS.map(({ slug, label }) => {
        const n = (bar && bar[slug]) || 0;
        if (!n) return null;
        return el("span", null,
          el("i", { class: `seg-${slug}` }),
          `${label} `,
          el("b", { text: String(n) }),
        );
      }),
    );
  }

  function storyCard(story) {
    const badge = story.blindspot
      ? el("span", {
          class: `badge bs-${story.blindspot}`,
          text: `${story.blindspot === "left" ? "Left" : "Right"} blindspot`,
        })
      : null;

    const pills = el("div", { class: "pills" },
      el("span", { class: "pill" }, el("b", { text: String(story.outlet_count) }), " outlets"),
      story.factuality != null
        ? el("span", { class: "pill" }, "Factuality ", el("b", { text: pct(story.factuality) }))
        : null,
      story.owner_flag
        ? el("span", { class: "pill flag" }, "Owner: ", el("b", { text: `${story.owner_top} (${story.owner_top_count})` }))
        : null,
      story.countries && story.countries.length > 1
        ? el("span", { class: "pill" }, el("b", { text: String(story.countries.length) }), " countries")
        : null,
    );

    const framing = (story.framing || []).slice(0, 3).map((f) => {
      const href = safeHref(f.url);
      return el("div", { class: "framing-row" },
        el("span", { class: "framing-tag" }, el("i", { class: `seg-${f.lean_slug}` }), f.source),
        href
          ? el("a", { href, target: "_blank", rel: "noopener noreferrer", text: f.title })
          : el("span", { text: f.title }),
      );
    });

    return el("article", { class: "story" },
      badge,
      el("h2", null,
        el("a", {
          href: `#story/${encodeURIComponent(story.id)}`,
          text: story.title,
        }),
      ),
      el("p", { class: "story-meta" },
        el("b", { text: story.title_source }),
        story.last_published ? el("span", { class: "dot", text: relTime(story.last_published) }) : null,
        story.article_count > story.outlet_count
          ? el("span", { class: "dot", text: `${story.article_count} articles` })
          : null,
      ),
      story.summary ? el("p", { class: "story-summary", text: story.summary }) : null,
      biasBar(story.bar, story.outlet_count),
      biasLegend(story.bar),
      framing.length ? el("div", { class: "framing-list" }, framing) : null,
      pills,
      el("div", { class: "story-actions" },
        el("a", { class: "btn", href: `#story/${encodeURIComponent(story.id)}`, text: "Compare coverage" }),
      ),
    );
  }

  async function fetchJson(url) {
    const res = await fetch(url, { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function showView(name) {
    for (const view of document.querySelectorAll(".view")) {
      view.hidden = view.id !== `view-${name}`;
    }
    for (const btn of document.querySelectorAll(".tab")) {
      const active = name === "story" ? btn.dataset.tab === "clusters" : btn.dataset.tab === name;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-current", active ? "page" : "false");
    }
  }

  async function loadStatus() {
    try {
      const status = await fetchJson("/api/status");
      const fresh = $("freshness");
      if (status.refreshing) {
        fresh.textContent = "Refreshing feeds…";
        fresh.classList.add("busy");
        $("refresh").disabled = true;
        schedulePoll();
      } else {
        fresh.classList.remove("busy");
        $("refresh").disabled = false;
        fresh.textContent = status.meta
          ? `${status.meta.sources_ok}/${status.meta.source_count} sources · ${relTime(status.meta.generated)}`
          : "No edition yet";
        if (state.pollTimer) {
          clearTimeout(state.pollTimer);
          state.pollTimer = null;
        }
      }
      if (status.error) setBanner(`Last refresh failed: ${status.error}`, "warn");
      else setBanner("");
      return status;
    } catch {
      return null;
    }
  }

  function schedulePoll() {
    if (state.pollTimer) return;
    state.pollTimer = setTimeout(async () => {
      state.pollTimer = null;
      const status = await loadStatus();
      if (status && !status.refreshing && status.has_data) route();
      else if (status && status.refreshing) schedulePoll();
    }, 2500);
  }

  async function renderClusters() {
    const target = $("clusters-list");
    target.replaceChildren(el("div", { class: "empty" }, el("div", { class: "spinner" }), "Loading clusters…"));
    const params = new URLSearchParams({
      q: $("q").value.trim(),
      sort: $("sort").value,
      blindspot: $("blindspot").value,
      min_outlets: $("min_outlets").value,
      limit: "100",
    });
    try {
      const data = await fetchJson(`/api/stories?${params}`);
      $("result-count").textContent = `${data.total} cluster${data.total === 1 ? "" : "s"}`;
      if (!data.stories.length) {
        target.replaceChildren(el("p", { class: "empty", text: "No clusters match the current filters." }));
        return;
      }
      target.replaceChildren(...data.stories.map(storyCard));
    } catch (err) {
      if (err.status === 503) {
        target.replaceChildren(el("div", { class: "empty" }, el("div", { class: "spinner" }), "Fetching initial RSS feeds… this can take a moment."));
        schedulePoll();
      } else {
        target.replaceChildren(el("p", { class: "empty", text: err.message }));
      }
    }
  }

  async function renderStory(id) {
    const target = $("story-detail");
    target.replaceChildren(el("div", { class: "empty" }, el("div", { class: "spinner" }), "Loading coverage…"));
    try {
      const story = await fetchJson(`/api/story/${encodeURIComponent(id)}`);
      const pools = story.camp_pools || {};
      const rates = story.camp_rates || {};

      const rateRow = ["left", "center", "right"].map((camp) => {
        const count = (story.camp_counts && story.camp_counts[camp]) || 0;
        const pool = pools[camp] || 0;
        return el("div", { class: "stat" },
          el("b", { text: rates[camp] != null ? pct(rates[camp]) : "—" }),
          el("span", { text: `${camp[0].toUpperCase() + camp.slice(1)} rate (${count}/${pool})` }),
        );
      });

      const outletRows = story.articles.map((art) => {
        const href = safeHref(art.url);
        return el("div", { class: "outlet-row" },
          el("span", { class: "outlet-tag" }, el("i", { class: `seg-${art.lean_slug}` }), art.source),
          href
            ? el("a", { href, target: "_blank", rel: "noopener noreferrer", text: art.title })
            : el("span", { text: art.title }),
          el("span", { class: "when", text: relTime(art.published) }),
        );
      });

      const ownerTable = el("table", { class: "owners" },
        story.owners.map(([name, count]) =>
          el("tr", null, el("td", { text: name }), el("td", { text: String(count) })),
        ),
      );

      target.replaceChildren(
        el("article", { class: "story detail" },
          story.blindspot
            ? el("span", { class: `badge bs-${story.blindspot}`, text: `${story.blindspot === "left" ? "Left" : "Right"} blindspot` })
            : null,
          el("h1", { text: story.title }),
          el("p", { class: "story-meta" },
            el("b", { text: `${story.outlet_count} outlets` }),
            story.first_outlet ? el("span", { class: "dot", text: `First seen: ${story.first_outlet}` }) : null,
            story.last_published ? el("span", { class: "dot", text: `Latest: ${relTime(story.last_published)}` }) : null,
          ),
          story.summary ? el("p", { class: "story-summary", text: story.summary }) : null,
          biasBar(story.bar, story.outlet_count),
          biasLegend(story.bar),
          el("div", { class: "stat-row", style: "margin-top:16px" }, rateRow),
          el("h3", { class: "subhead", text: "All outlet headlines" }),
          el("div", { class: "outlet-list" }, outletRows),
          el("h3", { class: "subhead", text: "Parent ownership" }),
          ownerTable,
        ),
      );
    } catch (err) {
      target.replaceChildren(el("p", { class: "empty", text: err.message }));
    }
  }

  async function renderCoverage() {
    const target = $("coverage-body");
    target.replaceChildren(el("div", { class: "empty" }, el("div", { class: "spinner" }), "Loading coverage…"));
    try {
      const data = await fetchJson("/api/coverage");
      const meta = data.meta;
      const stats = el("div", { class: "stat-row" },
        el("div", { class: "stat" }, el("b", { text: String(meta.story_count) }), el("span", { text: "Story clusters" })),
        el("div", { class: "stat" }, el("b", { text: String(meta.article_count) }), el("span", { text: "Feed articles" })),
        el("div", { class: "stat" }, el("b", { text: `${meta.sources_ok}/${meta.source_count}` }), el("span", { text: "Sources responding" })),
        el("div", { class: "stat" }, el("b", { text: String(meta.blindspots.left + meta.blindspots.right) }), el("span", { text: "Blindspots flagged" })),
      );

      const barCard = el("section", { class: "story" },
        el("h2", { text: "Corpus distribution across responding outlets" }),
        biasBar(meta.bar),
        biasLegend(meta.bar),
      );

      const ownerMax = Math.max(1, ...(meta.top_owners || []).map(([, n]) => n));
      const ownersCard = el("section", { class: "story" },
        el("h2", { text: "Top parent owners by article volume" }),
        el("table", { class: "owners" },
          (meta.top_owners || []).map(([name, count]) =>
            el("tr", null,
              el("td", { text: name }),
              el("td", { style: "width:40%" }, el("div", { class: "meter", style: `width:${(count / ownerMax) * 100}%` })),
              el("td", { text: String(count) }),
            ),
          ),
        ),
      );

      const rightList = data.blindspots.right || [];
      const leftList = data.blindspots.left || [];

      target.replaceChildren(
        stats,
        barCard,
        ownersCard,
        el("div", { class: "section-head" }, el("h3", { text: "Right blindspots" }), el("span", { text: `${rightList.length} stories` })),
        rightList.length ? el("div", null, rightList.map(storyCard)) : el("p", { class: "muted-note", text: "None flagged in the current edition." }),
        el("div", { class: "section-head" }, el("h3", { text: "Left blindspots" }), el("span", { text: `${leftList.length} stories` })),
        leftList.length ? el("div", null, leftList.map(storyCard)) : el("p", { class: "muted-note", text: "None flagged in the current edition." }),
      );
    } catch (err) {
      if (err.status === 503) {
        target.replaceChildren(el("div", { class: "empty" }, el("div", { class: "spinner" }), "Fetching initial RSS feeds…"));
        schedulePoll();
      } else {
        target.replaceChildren(el("p", { class: "empty", text: err.message }));
      }
    }
  }

  function paintSources() {
    const data = state.sources;
    if (!data) return;
    const query = $("source-q").value.trim().toLowerCase();
    const filter = $("source-status").value;

    const list = data.sources.filter((s) => {
      if (filter === "ok" && s.article_count <= 0) return false;
      if (filter === "error" && s.article_count > 0 && !s.error) return false;
      if (query) {
        const hay = `${s.name} ${s.owner} ${s.country} ${s.lean_label}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    $("source-count").textContent = `${list.length} of ${data.sources.length} sources`;
    const body = $("sources-body");
    if (!list.length) {
      body.replaceChildren(el("p", { class: "empty", text: "No sources match your search." }));
      return;
    }

    const cards = list.map((s) => {
      const statusText = s.article_count > 0
        ? `${s.feeds_ok}/${s.feeds} feeds ok · ${s.article_count} items`
        : `0 items${s.error ? ` · ${s.error}` : ""}`;
      return el("article", { class: `card ${s.lean_slug}` },
        el("span", { class: "n", text: s.country }),
        el("h4", { text: s.name }),
        el("p", { text: `${s.lean_label} · ${s.factuality || "unrated"} · ${s.owner}` }),
        el("p", { class: s.error ? "src-err" : "src-ok", text: statusText }),
      );
    });
    body.replaceChildren(el("div", { class: "grid" }, cards));
  }

  async function renderSources() {
    const body = $("sources-body");
    if (!state.sources) {
      body.replaceChildren(el("div", { class: "empty" }, el("div", { class: "spinner" }), "Loading sources…"));
    }
    try {
      state.sources = await fetchJson("/api/sources");
      paintSources();
    } catch (err) {
      if (err.status === 503) {
        body.replaceChildren(el("div", { class: "empty" }, el("div", { class: "spinner" }), "Fetching initial RSS feeds…"));
        schedulePoll();
      } else {
        body.replaceChildren(el("p", { class: "empty", text: err.message }));
      }
    }
  }

  function paintMatrix() {
    const data = state.matrix;
    const body = $("matrix-body");
    if (!data) return;

    const columns = data.columns || [];
    const stories = data.stories || [];
    const q = state.matrixQuery.trim().toLowerCase();

    const filtered = stories.filter((s) => {
      if (state.matrixLens === "blindspot" && !s.blindspot) return false;
      if (state.matrixLens === "wide" && s.outlet_count < 5) return false;
      if (state.matrixLens === "cross" && !((s.camp_counts?.left || 0) > 0 && (s.camp_counts?.right || 0) > 0)) return false;
      if (q) {
        const hay = `${s.title} ${s.title_source} ${s.articles.map((a) => `${a.source} ${a.title}`).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const wrap = el("div", { class: "uv-matrix" });
    const head = el("div", { class: "uv-mx-head" },
      el("div", { class: "uv-mx-head-left" },
        el("h1", { class: "uv-mx-title", text: "Coverage Matrix" }),
        el("span", { class: "uv-mx-reviewed", text: `${filtered.length} / ${stories.length} clusters · ${columns.length} top outlets` }),
      ),
      el("input", {
        class: "search mx-search",
        type: "search",
        value: state.matrixQuery,
        placeholder: "Filter matrix…",
        "aria-label": "Filter coverage matrix",
        oninput: (e) => {
          state.matrixQuery = e.target.value;
          const cursor = e.target.selectionStart;
          paintMatrix();
          const input = body.querySelector(".mx-search");
          if (input) {
            input.focus();
            input.setSelectionRange(cursor, cursor);
          }
        },
      }),
    );

    const lensDefs = [
      ["all", `All (${stories.length})`],
      ["blindspot", `Blindspots (${stories.filter((s) => s.blindspot).length})`],
      ["wide", `5+ outlets (${stories.filter((s) => s.outlet_count >= 5).length})`],
      ["cross", `Cross-camp (${stories.filter((s) => (s.camp_counts?.left || 0) > 0 && (s.camp_counts?.right || 0) > 0).length})`],
    ];
    const tabs = el("div", { class: "uv-mx-tabs", role: "tablist", "aria-label": "Matrix lens" },
      lensDefs.map(([id, label]) =>
        el("button", {
          class: "uv-mx-tab",
          type: "button",
          role: "tab",
          "aria-selected": String(state.matrixLens === id),
          text: label,
          onclick: () => {
            state.matrixLens = id;
            paintMatrix();
          },
        }),
      ),
    );
    const lensBar = el("div", { class: "uv-mx-lens-bar" },
      tabs,
      el("span", { class: "uv-mx-legend", text: "● covered · — skipped" }),
    );
    wrap.append(head, lensBar);

    if (!filtered.length) {
      wrap.append(el("p", { class: "empty", text: "No clusters match this matrix lens." }));
      body.replaceChildren(wrap);
      return;
    }

    const colTemplate = `minmax(240px, 1fr) repeat(${columns.length}, 60px) 138px`;
    const grid = el("div", { class: "uv-mx-grid" });

    const headRow = el("div", { class: "uv-mx-row uv-mx-header-row", style: `grid-template-columns:${colTemplate}` },
      el("div", { class: "uv-mx-col-story", text: "Story cluster" }),
      columns.map((col) =>
        el("div", { class: "uv-mx-col-src", title: `${col.name} (${col.lean_label}, ${col.cluster_count} clusters)` },
          el("span", { class: `uv-src-dot seg-${col.lean_slug}` }),
          el("span", { text: shortSourceName(col.name) }),
        ),
      ),
      el("div", { class: "uv-mx-col-act", text: "Compare" }),
    );
    grid.append(headRow);

    for (const story of filtered) {
      const isOpen = state.matrixExpanded === story.id;
      const entry = el("div", { class: `uv-mx-entry${isOpen ? " is-open" : ""}` });
      const bySource = new Map(story.articles.map((a) => [a.source_id, a]));

      const meta = el("div", { class: "uv-mx-meta" },
        el("span", { class: "uv-mx-count", text: `${story.outlet_count} outlets` }),
        story.last_published ? el("time", { text: relTime(story.last_published) }) : null,
        story.blindspot
          ? el("span", { class: `badge bs-${story.blindspot} mx-badge`, text: `${story.blindspot} blindspot` })
          : null,
      );

      const storyCol = el("div", { class: "uv-mx-col-story" },
        meta,
        el("a", {
          class: "uv-mx-headline",
          href: `#story/${encodeURIComponent(story.id)}`,
          text: story.title,
        }),
      );

      const cells = columns.map((col) => {
        const hit = bySource.get(col.id);
        if (!hit) {
          return el("div", { class: "uv-mx-col-src uv-mx-cell is-void", title: `${col.name}: not covered` },
            el("span", { class: "uv-void-mark", text: "—" }),
          );
        }
        const href = safeHref(hit.url);
        const dot = el("span", { class: `uv-hit-dot seg-${col.lean_slug}` });
        return el("div", { class: "uv-mx-col-src uv-mx-cell is-hit", title: `${col.name}: ${hit.title}` },
          href
            ? el("a", { href, target: "_blank", rel: "noopener noreferrer", "aria-label": `${col.name}: ${hit.title}` }, dot)
            : dot,
        );
      });

      const actCol = el("div", { class: "uv-mx-col-act" },
        el("button", {
          class: "btn mx-btn",
          type: "button",
          "aria-expanded": String(isOpen),
          text: isOpen ? "Close" : "Diff",
          onclick: () => {
            state.matrixExpanded = isOpen ? null : story.id;
            paintMatrix();
          },
        }),
        el("a", { class: "btn ghost mx-btn", href: `#story/${encodeURIComponent(story.id)}`, text: "Full" }),
      );

      entry.append(el("div", { class: "uv-mx-row uv-mx-data-row", style: `grid-template-columns:${colTemplate}` },
        storyCol, cells, actCol,
      ));

      if (isOpen) {
        const list = el("ul", { class: "uv-mx-drawer-list" },
          story.articles.map((art) => {
            const href = safeHref(art.url);
            const parts = art.title !== story.title
              ? distinctWordParts(art.title, story.title).map((p) =>
                  p.distinct ? el("mark", { class: "uv-diff", text: p.text }) : document.createTextNode(p.text),
                )
              : [document.createTextNode(art.title)];
            return el("li", { class: "uv-mx-drawer-item" },
              el("span", { class: "uv-mx-drawer-pub" },
                el("i", { class: `seg-${art.lean_slug}` }),
                art.source,
              ),
              el("div", null,
                href
                  ? el("a", { class: "uv-mx-drawer-link", href, target: "_blank", rel: "noopener noreferrer" }, parts)
                  : el("span", { class: "uv-mx-drawer-link" }, parts),
                el("div", { class: "uv-mx-drawer-meta", text: [art.lean_label, relTime(art.published)].filter(Boolean).join(" · ") }),
              ),
            );
          }),
        );
        entry.append(el("div", { class: "uv-mx-drawer" }, list));
      }
      grid.append(entry);
    }

    wrap.append(grid);
    body.replaceChildren(wrap);
  }

  async function renderMatrix() {
    const body = $("matrix-body");
    if (!state.matrix) {
      body.replaceChildren(el("div", { class: "empty" }, el("div", { class: "spinner" }), "Loading coverage matrix…"));
    }
    try {
      state.matrix = await fetchJson("/api/matrix?cols=8");
      paintMatrix();
    } catch (err) {
      if (err.status === 503) {
        body.replaceChildren(el("div", { class: "empty" }, el("div", { class: "spinner" }), "Fetching initial RSS feeds…"));
        schedulePoll();
      } else {
        body.replaceChildren(el("p", { class: "empty", text: err.message }));
      }
    }
  }

  function route() {
    const hash = location.hash || "#clusters";
    if (hash.startsWith("#story/")) {
      showView("story");
      renderStory(decodeURIComponent(hash.slice("#story/".length)));
    } else if (hash === "#matrix") {
      showView("matrix");
      renderMatrix();
    } else if (hash === "#coverage") {
      showView("coverage");
      renderCoverage();
    } else if (hash === "#sources") {
      showView("sources");
      renderSources();
    } else {
      showView("clusters");
      renderClusters();
    }
  }

  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      location.hash = `#${btn.dataset.tab}`;
    });
  });

  $("back-to-clusters").addEventListener("click", () => {
    location.hash = "#clusters";
  });

  $("refresh").addEventListener("click", async () => {
    $("refresh").disabled = true;
    await fetch("/api/refresh", { method: "POST" });
    await loadStatus();
  });

  let searchTimer = null;
  $("q").addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderClusters, 150);
  });
  ["sort", "blindspot", "min_outlets"].forEach((id) => {
    $(id).addEventListener("change", renderClusters);
  });
  $("filters").addEventListener("submit", (e) => {
    e.preventDefault();
    renderClusters();
  });

  $("source-q").addEventListener("input", paintSources);
  $("source-status").addEventListener("change", paintSources);

  window.addEventListener("hashchange", route);
  loadStatus();
  route();
})();
