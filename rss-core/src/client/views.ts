/** Unified Edition (Contact Sheet), Coverage Matrix, and Substack/Essay views for rss-core. */
import type { FeedKind } from "../feeds/classify.ts";
import { distinctWordParts, type StoryCluster } from "../feeds/cluster.ts";
import type { FeedRecord, ItemRecord } from "./db.ts";

export type LayoutMode = "edition" | "matrix" | "essays";
export type MatrixLens = "all" | "multi" | "topic" | "single";

export interface UnifiedViewContext {
  newsFeeds: FeedRecord[];
  clusters: StoryCluster<ItemRecord>[];
  essays: ItemRecord[];
  feedKindMap: Map<string, FeedKind>;
  previewMode: boolean;
  readTimeLabel: (item: ItemRecord) => string | null;
  relativeTime: (iso: string) => string;
  signalColor: (feedId: string) => string;
  onOpenReader: (item: ItemRecord, trigger: HTMLElement) => void;
  onOpenExternal: (item: ItemRecord) => void;
  onToggleRead: (item: ItemRecord, markRead: boolean) => Promise<void>;
  onToggleSave: (item: ItemRecord) => Promise<void>;
  onMarkClusterRead: (cluster: StoryCluster<ItemRecord>, markRead: boolean) => Promise<void>;
  onSwitchLayout: (layout: LayoutMode, lens?: MatrixLens) => void;
  initialMatrixLens?: MatrixLens;
}

const EDITION_SIZE = 6;
const MAX_MATRIX_SOURCES = 6;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function extIcon(cls = "uv-ext"): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", cls);
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M7 17 17 7M9 7h8v8");
  svg.appendChild(path);
  return svg;
}

function safeHref(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

function appendTitleWithArrow(anchor: HTMLAnchorElement, text: string, iconCls = "uv-ext"): void {
  const words = text.trim().split(/\s+/);
  const last = words.pop() ?? "";
  if (words.length) anchor.append(document.createTextNode(words.join(" ") + " "));
  const tail = el("span", "uv-nowrap", last);
  tail.append(extIcon(iconCls));
  anchor.append(tail);
}

const RIBBON_TOPIC: Record<string, string> = {
  science: "SCI",
  "computer science": "CS",
  technology: "TECH",
  business: "BIZ",
  politics: "POL",
  health: "HLTH",
  security: "SEC",
  world: "WORLD",
  culture: "CULT",
  energy: "ENGY",
  policy: "PLCY",
};

function shortTopicLabel(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const key = raw.trim().toLowerCase();
  if (RIBBON_TOPIC[key]) return RIBBON_TOPIC[key];
  const first = raw.trim().split(/\s+/)[0] ?? "";
  return first.slice(0, 4).toUpperCase() || fallback;
}

function shortSourceName(name: string): string {
  const clean = name.trim();
  if (clean.length <= 10) return clean;
  const words = clean.split(/\s+/);
  if (words.length >= 2) return words.map((w) => w[0]?.toUpperCase() ?? "").join("").slice(0, 4);
  return clean.slice(0, 8);
}

function clusterIsRead(cluster: StoryCluster<ItemRecord>): boolean {
  return cluster.items.every((item) => item.readAt !== null);
}

function clusterIsSaved(cluster: StoryCluster<ItemRecord>): boolean {
  return cluster.items.some((item) => item.savedAt !== null);
}

function renderCompareDialog(cluster: StoryCluster<ItemRecord>, ctx: UnifiedViewContext, trigger: HTMLElement): void {
  const dialog = el("dialog", "uv-dialog");
  dialog.setAttribute("aria-label", `Compare coverage: ${cluster.title}`);

  const head = el("div", "uv-dialog-head");
  head.append(el("h2", "uv-dialog-title", cluster.title));
  const closeBtn = el("button", "uv-btn uv-btn-dark", "Close");
  closeBtn.type = "button";
  closeBtn.addEventListener("click", () => dialog.close());
  head.append(closeBtn);
  dialog.append(head);

  const list = el("ul", "uv-dialog-list");
  for (const item of cluster.items) {
    const li = el("li", "uv-dialog-row");
    const pub = el("span", "uv-dialog-pub", item.publisher || item.domain);
    pub.style.setProperty("--dot", ctx.signalColor(item.feedId));
    const body = el("div", "uv-dialog-body");
    const href = safeHref(item.url);
    if (href) {
      const a = el("a", "uv-dialog-link");
      a.href = href;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      if (item.title !== cluster.title) {
        for (const part of distinctWordParts(item.title, cluster.title)) {
          a.append(part.distinct ? el("mark", "uv-diff", part.text) : document.createTextNode(part.text));
        }
        a.append(extIcon("uv-ext"));
      } else {
        appendTitleWithArrow(a, item.title);
      }
      a.addEventListener("click", () => ctx.onOpenExternal(item));
      body.append(a);
    } else {
      body.append(el("span", "uv-dialog-link", item.title));
    }
    const meta = el("div", "uv-dialog-meta");
    meta.append(el("span", "", ctx.relativeTime(item.publishedAt)));
    const readBtn = el("button", "uv-link-btn", "Open in reader");
    readBtn.type = "button";
    readBtn.addEventListener("click", () => {
      dialog.close();
      ctx.onOpenReader(item, trigger);
    });
    meta.append(readBtn);
    body.append(meta);
    li.append(pub, body);
    list.append(li);
  }
  dialog.append(list);

  dialog.addEventListener("close", () => {
    dialog.remove();
    if (trigger.isConnected) trigger.focus({ preventScroll: true });
  });
  document.body.append(dialog);
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
}

/* ── View 1: Contact Sheet (Edition) ──────────────────────────────────────── */

export function renderEditionView(container: HTMLElement, ctx: UnifiedViewContext): void {
  const wrap = el("div", "uv-edition");
  const plates = ctx.clusters.slice(0, EDITION_SIZE);
  const rest = ctx.clusters.slice(EDITION_SIZE);
  const doneCount = plates.filter(clusterIsRead).length;
  const allDone = plates.length > 0 && doneCount === plates.length;

  // Carbon darkroom masthead & 6-slot #D9FA46 progress ribbon
  const mast = el("div", "uv-cs-mast");
  const mastTop = el("div", "uv-cs-mast-top");
  mastTop.append(el("h1", "uv-cs-title", "Contact Sheet"));
  const mastRight = el("div", "uv-cs-mast-right");
  mastRight.append(el("span", "uv-cs-progress", `${doneCount} / ${plates.length} reviewed`));
  const jumpMatrix = el("button", "uv-btn uv-btn-ghost-inv uv-btn-sm", "Full Matrix →");
  jumpMatrix.type = "button";
  jumpMatrix.addEventListener("click", () => ctx.onSwitchLayout("matrix"));
  mastRight.append(jumpMatrix);
  mastTop.append(mastRight);
  mast.append(mastTop);

  const ribbon = el("div", "uv-cs-ribbon");
  ribbon.setAttribute("role", "list");
  ribbon.setAttribute("aria-label", "Edition progress");
  plates.forEach((cluster, idx) => {
    const done = clusterIsRead(cluster);
    const slot = el("button", `uv-cs-slot${done ? " is-done" : ""}`);
    slot.type = "button";
    slot.setAttribute("role", "listitem");
    slot.setAttribute("aria-label", `Plate ${idx + 1} ${done ? "reviewed" : "unread"}: ${cluster.title}`);
    const label = shortTopicLabel(cluster.topics[0], shortSourceName(cluster.leadItem.publisher || cluster.leadItem.domain).toUpperCase());
    slot.append(
      el("span", "uv-cs-slot-num", String(idx + 1).padStart(2, "0")),
      el("span", "uv-cs-slot-lbl", done ? "✓" : label),
    );
    slot.addEventListener("click", () => {
      const target = wrap.querySelector(`[data-plate-id="${CSS.escape(cluster.id)}"]`);
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    ribbon.append(slot);
  });
  mast.append(ribbon);
  wrap.append(mast);

  if (plates.length > 0) {
    const grid = el("div", "uv-cs-grid");
    plates.forEach((cluster, idx) => {
      const lead = cluster.leadItem;
      const done = clusterIsRead(cluster);
      const saved = clusterIsSaved(cluster);
      const card = el("article", `uv-cs-plate uv-cs-plate-${idx + 1}${done ? " is-done" : ""}`);
      card.dataset.plateId = cluster.id;

      // Show real feed artwork when provided; otherwise stay cleanly typographic.
      if (lead.image && safeHref(lead.image)) {
        const frame = el("div", "uv-cs-art-frame");
        const img = el("img", "uv-cs-art");
        img.src = lead.image;
        img.alt = "";
        img.loading = idx < 2 ? "eager" : "lazy";
        img.referrerPolicy = "no-referrer";
        img.addEventListener("error", () => frame.remove());
        frame.append(img);
        card.append(frame);
      }

      const body = el("div", "uv-cs-body");
      const meta = el("div", "uv-cs-meta");
      meta.append(
        el("span", "uv-cs-index", String(idx + 1).padStart(2, "0")),
        el("span", "uv-cs-source", lead.publisher || lead.domain),
      );
      if (cluster.topics[0]) meta.append(el("span", "uv-cs-topic", cluster.topics[0].toUpperCase()));
      if (cluster.sourceCount > 1) {
        const multiBtn = el("button", "uv-cs-multi", `${cluster.sourceCount} sources ↗`);
        multiBtn.type = "button";
        multiBtn.addEventListener("click", () => ctx.onSwitchLayout("matrix", "multi"));
        meta.append(multiBtn);
      }
      body.append(meta);

      const h2 = el("h2", "uv-cs-plate-title");
      const href = safeHref(lead.url);
      if (href) {
        const a = el("a", "uv-cs-plate-link");
        a.href = href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        appendTitleWithArrow(a, cluster.title, "uv-ext");
        a.addEventListener("click", () => ctx.onOpenExternal(lead));
        h2.append(a);
      } else {
        h2.textContent = cluster.title;
      }
      body.append(h2);

      if (lead.excerpt) {
        const snip = lead.excerpt.length > 180 ? lead.excerpt.slice(0, 178).replace(/\s+\S*$/, "") + "…" : lead.excerpt;
        body.append(el("p", "uv-cs-excerpt", snip));
      }

      const footer = el("div", "uv-cs-footer");
      const byline = el("div", "uv-cs-byline");
      byline.append(el("time", "", ctx.relativeTime(lead.publishedAt)));
      const readTime = ctx.readTimeLabel(lead);
      if (readTime) byline.append(el("span", "", readTime));
      if (cluster.sourceCount > 1) {
        byline.append(el("span", "", `${cluster.items.length} reports grouped`));
      }
      footer.append(byline);

      const actions = el("div", "uv-cs-actions");
      const readBtn = el("button", "uv-btn uv-btn-primary", "Read here");
      readBtn.type = "button";
      readBtn.addEventListener("click", () => ctx.onOpenReader(lead, readBtn));
      actions.append(readBtn);

      if (cluster.sourceCount > 1) {
        const cmpBtn = el("button", "uv-btn", `Compare ${cluster.sourceCount}`);
        cmpBtn.type = "button";
        cmpBtn.addEventListener("click", () => renderCompareDialog(cluster, ctx, cmpBtn));
        actions.append(cmpBtn);
      }

      if (!ctx.previewMode) {
        const saveBtn = el("button", "uv-btn", saved ? "Saved" : "Save");
        saveBtn.type = "button";
        saveBtn.setAttribute("aria-pressed", String(saved));
        saveBtn.addEventListener("click", () => void ctx.onToggleSave(lead));
        actions.append(saveBtn);

        const doneBtn = el("button", "uv-btn uv-btn-check", done ? "Reviewed" : "Mark done");
        doneBtn.type = "button";
        doneBtn.setAttribute("aria-pressed", String(done));
        doneBtn.addEventListener("click", () => void ctx.onMarkClusterRead(cluster, !done));
        actions.append(doneBtn);
      }

      footer.append(actions);
      body.append(footer);
      card.append(body);
      grid.append(card);
    });
    wrap.append(grid);

    // Carbon Edition Complete stamp
    const stamp = el("section", `uv-cs-stamp${allDone ? " is-complete" : ""}`);
    const sText = el("div", "uv-cs-stamp-text");
    sText.append(
      el("strong", "", allDone ? "Edition Complete · 6 / 6" : `${doneCount} of ${plates.length} plates reviewed`),
      el("span", "", allDone ? "You’re caught up on today’s news proof sheet." : "Mark plates as you finish to close this session."),
    );
    const sBtns = el("div", "uv-cs-stamp-btns");
    if (!ctx.previewMode && !allDone) {
      const finishBtn = el("button", "uv-btn uv-btn-signal", `Mark all ${plates.length} reviewed`);
      finishBtn.type = "button";
      finishBtn.addEventListener("click", async () => {
        for (const c of plates) {
          if (!clusterIsRead(c)) await ctx.onMarkClusterRead(c, true);
        }
      });
      sBtns.append(finishBtn);
    }
    const matrixBtn = el("button", "uv-btn uv-btn-ghost-inv", `Explore all ${ctx.clusters.length} in Matrix →`);
    matrixBtn.type = "button";
    matrixBtn.addEventListener("click", () => ctx.onSwitchLayout("matrix"));
    sBtns.append(matrixBtn);
    stamp.append(sText, sBtns);
    wrap.append(stamp);
  } else {
    const empty = el("div", "uv-empty");
    empty.append(el("p", "", "No news dispatches in this view yet. Add a news RSS feed or switch to Essays."));
    wrap.append(empty);
  }

  // Quiet single-author Substack & essay shelf
  if (ctx.essays.length > 0) {
    const shelf = el("section", "uv-essay-shelf");
    shelf.setAttribute("aria-label", "Substacks and essays");
    const eHead = el("div", "uv-essay-shelf-head");
    const eTitleWrap = el("div", "uv-essay-shelf-title-wrap");
    eTitleWrap.append(
      el("h2", "uv-essay-shelf-title", "From your Substacks & essays"),
      el("span", "uv-essay-shelf-note", "Single-author RSS · unclustered"),
    );
    const allBtn = el("button", "uv-btn uv-btn-sm", `All ${ctx.essays.length} essays →`);
    allBtn.type = "button";
    allBtn.addEventListener("click", () => ctx.onSwitchLayout("essays"));
    eHead.append(eTitleWrap, allBtn);
    shelf.append(eHead);

    const ul = el("ul", "uv-essay-shelf-grid");
    for (const item of ctx.essays.slice(0, 4)) {
      const li = el("li", "uv-essay-shelf-row");
      const meta = el("div", "uv-essay-meta");
      meta.append(el("span", "uv-essay-pub", item.publisher || item.domain));
      if (item.author && item.author !== item.publisher) meta.append(el("span", "", `by ${item.author}`));
      meta.append(el("time", "", ctx.relativeTime(item.publishedAt)));
      const rt = ctx.readTimeLabel(item);
      if (rt) meta.append(el("span", "", rt));
      li.append(meta);

      const titleBtn = el("button", "uv-essay-title-btn", item.title);
      titleBtn.type = "button";
      titleBtn.addEventListener("click", () => ctx.onOpenReader(item, titleBtn));
      li.append(titleBtn);

      if (item.excerpt) {
        const snip = item.excerpt.length > 140 ? item.excerpt.slice(0, 138).replace(/\s+\S*$/, "") + "…" : item.excerpt;
        li.append(el("p", "uv-essay-excerpt", snip));
      }
      ul.append(li);
    }
    shelf.append(ul);
    wrap.append(shelf);
  }

  // Compact second-tier news index
  if (rest.length > 0) {
    const more = el("section", "uv-cs-more");
    const mHead = el("div", "uv-cs-more-head");
    mHead.append(el("h2", "uv-cs-more-title", `More from this edition (${rest.length})`));
    const mBtn = el("button", "uv-btn uv-btn-sm", "Compare all in Matrix →");
    mBtn.type = "button";
    mBtn.addEventListener("click", () => ctx.onSwitchLayout("matrix"));
    mHead.append(mBtn);
    more.append(mHead);

    const ol = el("ol", "uv-cs-more-list");
    rest.slice(0, 12).forEach((cluster, i) => {
      const li = el("li", "uv-cs-more-row");
      li.append(el("span", "uv-cs-more-num", String(EDITION_SIZE + i + 1).padStart(2, "0")));
      const btn = el("button", "uv-cs-more-link", cluster.title);
      btn.type = "button";
      btn.addEventListener("click", () => ctx.onOpenReader(cluster.leadItem, btn));
      li.append(btn);
      li.append(el("span", "uv-cs-more-meta", `${cluster.leadItem.publisher || cluster.leadItem.domain} · ${ctx.relativeTime(cluster.leadItem.publishedAt)}`));
      ol.append(li);
    });
    more.append(ol);
    wrap.append(more);
  }

  container.replaceChildren(wrap);
}

/* ── View 2: Coverage Matrix (Subscribed Source Coverage & Word Diffs) ────── */

export function renderMatrixView(container: HTMLElement, ctx: UnifiedViewContext): void {
  const wrap = el("div", "uv-matrix");
  let lens: MatrixLens = ctx.initialMatrixLens ?? "all";
  let hideReviewed = false;
  let expandedId: string | null = null;

  // Choose top active news feeds as matrix columns (honest subscribed source coverage!)
  const feedCounts = new Map<string, number>();
  for (const c of ctx.clusters) {
    for (const sid of c.sourceIds) feedCounts.set(sid, (feedCounts.get(sid) ?? 0) + 1);
  }
  const columns = [...ctx.newsFeeds]
    .filter((f) => (feedCounts.get(f.id) ?? 0) > 0)
    .sort((a, b) => (feedCounts.get(b.id) ?? 0) - (feedCounts.get(a.id) ?? 0))
    .slice(0, MAX_MATRIX_SOURCES);

  const body = el("div", "uv-mx-body");

  const header = el("div", "uv-mx-head");
  const headLeft = el("div", "uv-mx-head-left");
  headLeft.append(el("h1", "uv-mx-title", "Coverage Matrix"));
  const revCount = ctx.clusters.filter(clusterIsRead).length;
  headLeft.append(el("span", "uv-mx-reviewed", `${revCount} / ${ctx.clusters.length} reviewed`));
  const backBtn = el("button", "uv-btn uv-btn-sm", "Today’s 6 →");
  backBtn.type = "button";
  backBtn.addEventListener("click", () => ctx.onSwitchLayout("edition"));
  header.append(headLeft, backBtn);
  wrap.append(header);

  const lensBar = el("div", "uv-mx-lens-bar");
  const tabs = el("div", "uv-mx-tabs");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "Matrix lens");
  const multiCount = ctx.clusters.filter((c) => c.sourceCount > 1).length;
  const lensBtns = new Map<MatrixLens, HTMLButtonElement>();
  const lensDefs: [MatrixLens, string][] = [
    ["all", `All (${ctx.clusters.length})`],
    ["multi", `Multi-source (${multiCount})`],
    ["topic", "By topic"],
    ["single", "Single-source"],
  ];
  for (const [id, label] of lensDefs) {
    const b = el("button", "uv-mx-tab", label);
    b.type = "button";
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(lens === id));
    b.addEventListener("click", () => {
      lens = id;
      for (const [k, btn] of lensBtns) btn.setAttribute("aria-selected", String(k === lens));
      draw();
    });
    lensBtns.set(id, b);
    tabs.append(b);
  }
  const rightCtrls = el("div", "uv-mx-right-ctrls");
  const hideBtn = el("button", "uv-btn uv-btn-sm", "Hide reviewed");
  hideBtn.type = "button";
  hideBtn.setAttribute("aria-pressed", "false");
  hideBtn.addEventListener("click", () => {
    hideReviewed = !hideReviewed;
    hideBtn.setAttribute("aria-pressed", String(hideReviewed));
    draw();
  });
  rightCtrls.append(hideBtn, el("span", "uv-mx-legend", "● covered · — skipped"));
  lensBar.append(tabs, rightCtrls);
  wrap.append(lensBar, body);

  function groupedClusters(): [string | null, StoryCluster<ItemRecord>[]][] {
    let list = ctx.clusters.filter((c) => !hideReviewed || !clusterIsRead(c));
    if (lens === "multi") list = list.filter((c) => c.sourceCount > 1);
    if (lens === "single") list = list.filter((c) => c.sourceCount === 1);
    if (lens === "topic") {
      const map = new Map<string, StoryCluster<ItemRecord>[]>();
      for (const c of list) {
        const key = c.topics[0] || "General";
        if (!map.has(key)) map.set(key, []);
        map.get(key)!.push(c);
      }
      return [...map.entries()].sort((a, b) => b[1].length - a[1].length);
    }
    return [[null, list]];
  }

  function draw(): void {
    body.replaceChildren();
    const groups = groupedClusters();
    const total = groups.reduce((acc, [, arr]) => acc + arr.length, 0);
    if (total === 0) {
      const empty = el("div", "uv-empty");
      empty.append(
        el("p", "", lens === "multi"
          ? "No stories were covered by multiple subscribed news feeds in this window yet."
          : "No news clusters match this lens."),
      );
      const reset = el("button", "uv-btn uv-btn-primary", "Show all clusters");
      reset.type = "button";
      reset.addEventListener("click", () => {
        lens = "all";
        hideReviewed = false;
        hideBtn.setAttribute("aria-pressed", "false");
        for (const [k, btn] of lensBtns) btn.setAttribute("aria-selected", String(k === lens));
        draw();
      });
      empty.append(reset);
      body.append(empty);
      return;
    }

    const colTemplate = `minmax(240px, 1fr) repeat(${columns.length}, 66px) 152px`;
    const grid = el("div", "uv-mx-grid");

    const headRow = el("div", "uv-mx-row uv-mx-header-row");
    headRow.style.gridTemplateColumns = colTemplate;
    headRow.append(el("div", "uv-mx-col-story", "Story cluster (headline opens publisher ↗)"));
    for (const feed of columns) {
      const cell = el("div", "uv-mx-col-src");
      cell.title = feed.title || feed.feedUrl;
      const dot = el("span", "uv-src-dot");
      dot.style.background = ctx.signalColor(feed.id);
      cell.append(dot, el("span", "uv-src-code", shortSourceName(feed.title || feed.feedUrl)));
      headRow.append(cell);
    }
    headRow.append(el("div", "uv-mx-col-act", "Actions"));
    grid.append(headRow);

    for (const [groupLabel, items] of groups) {
      if (groupLabel) {
        grid.append(el("div", "uv-mx-group-head", `${groupLabel} · ${items.length}`));
      }
      for (const cluster of items) {
        const isOpen = expandedId === cluster.id;
        const done = clusterIsRead(cluster);
        const entry = el("div", `uv-mx-entry${isOpen ? " is-open" : ""}${done ? " is-done" : ""}`);
        const row = el("div", "uv-mx-row uv-mx-data-row");
        row.style.gridTemplateColumns = colTemplate;

        const storyCol = el("div", "uv-mx-col-story");
        const meta = el("div", "uv-mx-meta");
        meta.append(el("span", "uv-mx-count", `${cluster.sourceCount} ${cluster.sourceCount === 1 ? "source" : "sources"}`));
        meta.append(el("time", "", ctx.relativeTime(cluster.leadItem.publishedAt)));
        if (cluster.topics[0]) meta.append(el("span", "uv-mx-topic", cluster.topics[0]));
        if (done) meta.append(el("span", "uv-mx-done-tag", "✓ Reviewed"));
        storyCol.append(meta);

        const href = safeHref(cluster.leadItem.url);
        if (href) {
          const a = el("a", "uv-mx-headline");
          a.href = href;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          appendTitleWithArrow(a, cluster.title);
          a.addEventListener("click", () => ctx.onOpenExternal(cluster.leadItem));
          storyCol.append(a);
        } else {
          storyCol.append(el("span", "uv-mx-headline", cluster.title));
        }
        row.append(storyCol);

        for (const feed of columns) {
          const hit = cluster.items.find((i) => i.feedId === feed.id);
          const cell = el("div", `uv-mx-col-src uv-mx-cell${hit ? " is-hit" : " is-void"}`);
          cell.title = hit ? `${feed.title}: ${hit.title}` : `${feed.title}: not covered`;
          if (hit) {
            const dot = el("span", "uv-hit-dot");
            dot.style.background = ctx.signalColor(feed.id);
            cell.append(dot);
          } else {
            cell.append(el("span", "uv-void-mark", "—"));
          }
          row.append(cell);
        }

        const actCol = el("div", "uv-mx-col-act");
        const btnLabel = cluster.sourceCount > 1 ? (isOpen ? "Close" : "Compare") : "Read";
        const actBtn = el("button", "uv-btn uv-btn-sm", btnLabel);
        actBtn.type = "button";
        if (cluster.sourceCount > 1) {
          actBtn.setAttribute("aria-expanded", String(isOpen));
          actBtn.addEventListener("click", () => {
            expandedId = isOpen ? null : cluster.id;
            draw();
          });
        } else {
          actBtn.addEventListener("click", () => ctx.onOpenReader(cluster.leadItem, actBtn));
        }
        actCol.append(actBtn);
        if (!ctx.previewMode) {
          const saved = clusterIsSaved(cluster);
          const saveBtn = el("button", "uv-btn uv-btn-sm", saved ? "Saved" : "Save");
          saveBtn.type = "button";
          saveBtn.setAttribute("aria-pressed", String(saved));
          saveBtn.addEventListener("click", () => void ctx.onToggleSave(cluster.leadItem));
          actCol.append(saveBtn);
        }
        row.append(actCol);
        entry.append(row);

        // Inline word-diff framing drawer for multi-source clusters
        if (isOpen && cluster.sourceCount > 1) {
          const drawer = el("div", "uv-mx-drawer");
          const list = el("ul", "uv-mx-drawer-list");
          for (const item of cluster.items) {
            const li = el("li", "uv-mx-drawer-item");
            const pub = el("span", "uv-mx-drawer-pub", item.publisher || item.domain);
            const content = el("div", "uv-mx-drawer-content");
            const iHref = safeHref(item.url);
            if (iHref) {
              const a = el("a", "uv-mx-drawer-link");
              a.href = iHref;
              a.target = "_blank";
              a.rel = "noopener noreferrer";
              if (item.title !== cluster.title) {
                for (const part of distinctWordParts(item.title, cluster.title)) {
                  a.append(part.distinct ? el("mark", "uv-diff", part.text) : document.createTextNode(part.text));
                }
                a.append(extIcon("uv-ext"));
              } else {
                appendTitleWithArrow(a, item.title);
              }
              a.addEventListener("click", () => ctx.onOpenExternal(item));
              content.append(a);
            } else {
              content.append(el("span", "uv-mx-drawer-link", item.title));
            }
            const readerBtn = el("button", "uv-link-btn", "Open in reader");
            readerBtn.type = "button";
            readerBtn.addEventListener("click", () => ctx.onOpenReader(item, readerBtn));
            content.append(el("div", "uv-mx-drawer-meta", ctx.relativeTime(item.publishedAt)), readerBtn);
            li.append(pub, content);
            list.append(li);
          }
          drawer.append(list);
          entry.append(drawer);
        }
        grid.append(entry);
      }
    }
    body.append(grid);
  }

  draw();
  container.replaceChildren(wrap);
}

/* ── View 3: Essays (Substack & Indie Single-Author RSS Desk) ─────────────── */

export function renderEssaysView(container: HTMLElement, ctx: UnifiedViewContext): void {
  const wrap = el("div", "uv-essays");
  const head = el("div", "uv-es-head");
  head.append(
    el("h1", "uv-es-title", "Substacks & Essays"),
    el("p", "uv-es-sub", "Single-author RSS feeds — unclustered, quiet reading, zero spectrum chrome."),
  );
  wrap.append(head);

  if (ctx.essays.length === 0) {
    const empty = el("div", "uv-empty");
    empty.append(el("p", "", "No Substack or essay feeds subscribed yet. Add any *.substack.com or blog URL — it routes here automatically."));
    wrap.append(empty);
    container.replaceChildren(wrap);
    return;
  }

  const list = el("ul", "uv-es-list");
  for (const item of ctx.essays) {
    const li = el("li", `uv-es-row${item.readAt ? " is-done" : ""}`);
    const meta = el("div", "uv-es-meta");
    meta.append(
      el("span", "uv-es-tag", "Substack / Essay"),
      el("span", "uv-es-pub", item.publisher || item.domain),
    );
    if (item.author && item.author !== item.publisher) {
      meta.append(el("span", "uv-es-author", `by ${item.author}`));
    }
    meta.append(el("time", "", ctx.relativeTime(item.publishedAt)));
    const rt = ctx.readTimeLabel(item);
    if (rt) meta.append(el("span", "", rt));
    li.append(meta);

    const titleBtn = el("button", "uv-es-title-btn", item.title);
    titleBtn.type = "button";
    titleBtn.addEventListener("click", () => ctx.onOpenReader(item, titleBtn));
    li.append(titleBtn);

    if (item.excerpt) li.append(el("p", "uv-es-excerpt", item.excerpt));

    const actions = el("div", "uv-es-actions");
    const openBtn = el("button", "uv-btn uv-btn-primary", "Open reader");
    openBtn.type = "button";
    openBtn.addEventListener("click", () => ctx.onOpenReader(item, openBtn));
    actions.append(openBtn);

    const href = safeHref(item.url);
    if (href) {
      const ext = el("a", "uv-btn", `Read at ${item.publisher || item.domain} ↗`);
      ext.href = href;
      ext.target = "_blank";
      ext.rel = "noopener noreferrer";
      ext.addEventListener("click", () => ctx.onOpenExternal(item));
      actions.append(ext);
    }

    if (!ctx.previewMode) {
      const saveBtn = el("button", "uv-btn", item.savedAt ? "Saved" : "Save");
      saveBtn.type = "button";
      saveBtn.setAttribute("aria-pressed", String(item.savedAt !== null));
      saveBtn.addEventListener("click", () => void ctx.onToggleSave(item));

      const readBtn = el("button", "uv-btn", item.readAt ? "Read" : "Mark read");
      readBtn.type = "button";
      readBtn.setAttribute("aria-pressed", String(item.readAt !== null));
      readBtn.addEventListener("click", () => void ctx.onToggleRead(item, item.readAt === null));
      actions.append(saveBtn, readBtn);
    }
    li.append(actions);
    list.append(li);
  }
  wrap.append(list);
  container.replaceChildren(wrap);
}
