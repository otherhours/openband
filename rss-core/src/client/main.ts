/** Openband RSS — Day-Grouped Dispatch Folio UI controller (local-first IndexedDB). */
import {
  exportOpml,
  exportSubscriptionsJson,
  type FeedRecord,
  getSettings,
  type ItemRecord,
  listFeeds,
  listItems,
  markItemRead,
  openReaderDB,
  parseOpmlUrls,
  removeFeed,
  setProxyBaseUrl,
  toggleItemSaved,
} from "./db.ts";
import { collectTopicOptions, filterItemsByTopicAndQuery } from "../feeds/filter.ts";
import {
  buildStationShareUrl,
  decodeStation,
  type StationPack,
} from "../feeds/station.ts";
import { ICONS, type RowGlyphState, stateGlyphSvg } from "./icons.ts";
import { fetchTransientStation, refreshAllFeeds, refreshFeed, subscribeToUrl } from "./sync.ts";

type ViewMode = "all" | "unread" | "saved";
type ReaderSize = "small" | "medium" | "large";

const READER_SIZE_KEY = "openband.rss.readerSize";
const SIGNAL_PALETTE = [
  "#9ed6ca",
  "#efa679",
  "#c3b2eb",
  "#c5da84",
  "#e6a3b6",
  "#e4c474",
  "#8fbde6",
];

// Live-verified starter feeds from the user's openband repos.
const STARTER_FEEDS = [
  "https://www.construction-physics.com/feed",
  "https://newsletter.gamediscover.co/feed",
  "https://feed.tedium.co/",
  "https://www.quantamagazine.org/feed/",
  "https://feeds.arstechnica.com/arstechnica/index",
];

function signalColor(feedId: string): string {
  let hash = 0;
  for (let i = 0; i < feedId.length; i++) {
    hash = (hash * 31 + feedId.charCodeAt(i)) | 0;
  }
  return SIGNAL_PALETTE[Math.abs(hash) % SIGNAL_PALETTE.length];
}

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

function estimateReadMinutes(item: ItemRecord): number | null {
  const plain = item.bodyHtml
    ? item.bodyHtml.replace(/<[^>]+>/g, " ")
    : item.excerpt;
  const words = plain.trim().split(/\s+/).filter(Boolean).length;
  if (words < 80) return null;
  return Math.max(1, Math.round(words / 220));
}

function formatDayLabel(date: Date, now: Date): string {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfDate) / 86_400_000);
  const formatted = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
    ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  }).format(date);

  if (dayDiff === 0) return `Today · ${formatted}`;
  if (dayDiff === 1) return `Yesterday · ${formatted}`;
  return formatted;
}

function formatDayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function formatRelativeTime(iso: string, nowMs: number): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const deltaMin = Math.max(0, Math.round((nowMs - ms) / 60_000));
  if (deltaMin < 1) return "just now";
  if (deltaMin < 60) return `${deltaMin}m ago`;
  const deltaHr = Math.round(deltaMin / 60);
  if (deltaHr < 24) return `${deltaHr}h ago`;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
  }).format(new Date(ms));
}

function formatClockTime(ms: number | null): string {
  if (!ms) return "never";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(ms));
}

function rowState(item: ItemRecord): RowGlyphState {
  if (item.savedAt !== null) return "saved";
  if (item.readAt !== null) return "read";
  if (item.isTruncated || !item.bodyHtml) return "truncated";
  return "unread";
}

function humanErrorHint(code: string | null, message: string | null): string {
  if (!code) return "";
  switch (code) {
    case "upstream_challenged":
      return "Site presented a bot challenge. You can try a proxy override in Sources.";
    case "upstream_timeout":
      return "Upstream timed out before responding. Cached dispatches remain readable.";
    case "rate_limited":
      return "Rate limit reached. Try again in a moment.";
    default:
      return message || code;
  }
}

function downloadBlob(filename: string, mime: string, content: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

async function boot() {
  const db = await openReaderDB();

  // Restore reading size preference.
  let readerSize: ReaderSize = "medium";
  try {
    const stored = localStorage.getItem(READER_SIZE_KEY);
    if (stored === "small" || stored === "medium" || stored === "large") {
      readerSize = stored;
    }
  } catch {
    // Storage unavailable.
  }
  document.documentElement.dataset.readerSize = readerSize;

  // Wire static icons.
  document.querySelectorAll<HTMLElement>("[data-icon]").forEach((node) => {
    const key = node.dataset.icon as keyof typeof ICONS;
    if (ICONS[key]) node.innerHTML = ICONS[key];
  });

  const sourceRail = document.getElementById("source-rail") as HTMLElement;
  const filterRailWrap = document.getElementById("filter-rail-wrap") as HTMLElement;
  const topicRail = document.getElementById("topic-rail") as HTMLElement;
  const keywordInput = document.getElementById("keyword-input") as HTMLInputElement;
  const stationBanner = document.getElementById("station-banner") as HTMLElement;
  const syncBanner = document.getElementById("sync-banner") as HTMLElement;
  const emptyState = document.getElementById("empty-state") as HTMLElement;
  const ledger = document.getElementById("ledger") as HTMLElement;
  const folioFooter = document.getElementById("folio-footer") as HTMLElement;
  const shareBtn = document.getElementById("btn-share") as HTMLButtonElement;
  const refreshBtn = document.getElementById("btn-refresh") as HTMLButtonElement;
  const refreshIcon = refreshBtn.querySelector(".btn-icon") as HTMLElement;

  const backdrop = document.getElementById("sheet-backdrop") as HTMLElement;
  const readingSheet = document.getElementById("reading-sheet") as HTMLElement;
  const sheetScroll = document.getElementById("sheet-scroll") as HTMLElement;
  const sheetDot = document.getElementById("sheet-dot") as HTMLElement;
  const sheetPublisher = document.getElementById("sheet-publisher") as HTMLElement;
  const sheetTitle = document.getElementById("sheet-title") as HTMLElement;
  const sheetMeta = document.getElementById("sheet-meta") as HTMLElement;
  const sheetHero = document.getElementById("sheet-hero") as HTMLElement;
  const sheetBody = document.getElementById("sheet-body") as HTMLElement;
  const sheetTeaser = document.getElementById("sheet-teaser") as HTMLElement;
  const sheetTeaserCopy = document.getElementById("sheet-teaser-copy") as HTMLElement;
  const sheetTeaserLink = document.getElementById("sheet-teaser-link") as HTMLAnchorElement;
  const sheetSizeBtn = document.getElementById("sheet-size") as HTMLButtonElement;
  const sheetSaveBtn = document.getElementById("sheet-save") as HTMLButtonElement;
  const sheetReadBtn = document.getElementById("sheet-read") as HTMLButtonElement;
  const sheetExternal = document.getElementById("sheet-external") as HTMLAnchorElement;
  const sheetCloseBtn = document.getElementById("sheet-close") as HTMLButtonElement;
  const sheetPrevBtn = document.getElementById("sheet-prev") as HTMLButtonElement;
  const sheetNextBtn = document.getElementById("sheet-next") as HTMLButtonElement;

  const manageSheet = document.getElementById("manage-sheet") as HTMLElement;
  const manageFeeds = document.getElementById("manage-feeds") as HTMLElement;
  const manageCloseBtn = document.getElementById("manage-close") as HTMLButtonElement;
  const proxyForm = document.getElementById("proxy-form") as HTMLFormElement;
  const proxyInput = document.getElementById("proxy-input") as HTMLInputElement;

  const addDialog = document.getElementById("add-dialog") as HTMLDialogElement;
  const addForm = document.getElementById("add-form") as HTMLFormElement;
  const addInput = document.getElementById("add-input") as HTMLInputElement;
  const addSubmit = document.getElementById("add-submit") as HTMLButtonElement;
  const addError = document.getElementById("add-error") as HTMLElement;
  const addCloseBtn = document.getElementById("add-close") as HTMLButtonElement;
  const shareDialog = document.getElementById("share-dialog") as HTMLDialogElement;
  const shareCloseBtn = document.getElementById("share-close") as HTMLButtonElement;
  const shareTitleInput = document.getElementById("share-title-input") as HTMLInputElement;
  const shareUrlOutput = document.getElementById("share-url-output") as HTMLInputElement;
  const shareCopyBtn = document.getElementById("share-copy") as HTMLButtonElement;
  const shareMeta = document.getElementById("share-meta") as HTMLElement;
  const toastEl = document.getElementById("toast") as HTMLElement;

  sheetExternal.innerHTML = ICONS.external;
  sheetCloseBtn.innerHTML = ICONS.close;
  manageCloseBtn.innerHTML = ICONS.close;
  addCloseBtn.innerHTML = ICONS.close;
  shareCloseBtn.innerHTML = ICONS.close;

  let viewMode: ViewMode = "all";
  let activeFeedId: string | undefined;
  let selectedTopics = new Set<string>();
  let keywordQuery = "";
  let activeItemId: string | null = null;
  let lastTriggerEl: HTMLElement | null = null;
  let currentFeeds: FeedRecord[] = [];
  let visibleItems: ItemRecord[] = [];
  let previewStation: { pack: StationPack; feeds: FeedRecord[]; items: ItemRecord[]; loading: boolean } | null = null;
  let isRefreshing = false;
  let toastTimer: number | null = null;

  function showToast(message: string, ms = 3200) {
    toastEl.textContent = message;
    toastEl.hidden = false;
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastEl.hidden = true;
      toastTimer = null;
    }, ms);
  }

  function updateViewTabs() {
    document.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((btn) => {
      btn.setAttribute("aria-selected", String(btn.dataset.view === viewMode));
    });
  }

  function renderSourceRail(feeds: FeedRecord[]) {
    sourceRail.replaceChildren();
    if (feeds.length === 0) return;

    const allChip = el("button", "source-chip", "All sources");
    allChip.type = "button";
    allChip.setAttribute("aria-pressed", String(activeFeedId === undefined));
    allChip.addEventListener("click", () => {
      activeFeedId = undefined;
      selectedTopics.clear();
      void render();
    });
    sourceRail.append(allChip);

    for (const feed of feeds) {
      const chip = el("button", "source-chip");
      chip.type = "button";
      chip.setAttribute("aria-pressed", String(activeFeedId === feed.id));
      const dot = el("span", feed.lastErrorCode ? "signal-dot is-error" : "signal-dot");
      if (!feed.lastErrorCode) {
        dot.style.setProperty("--dot-color", signalColor(feed.id));
      } else {
        chip.title = humanErrorHint(feed.lastErrorCode, feed.lastErrorMessage);
      }
      chip.append(dot, el("span", "", feed.title || feed.feedUrl));
      chip.addEventListener("click", () => {
        activeFeedId = activeFeedId === feed.id ? undefined : feed.id;
        selectedTopics.clear();
        void render();
      });
      sourceRail.append(chip);
    }
  }

  function renderFilterRail(baseItems: ItemRecord[], hasFeeds: boolean) {
    filterRailWrap.hidden = !hasFeeds;
    topicRail.replaceChildren();
    if (!hasFeeds) return;

    const options = collectTopicOptions(baseItems, 12);
    if (options.length === 0 && selectedTopics.size === 0) return;

    for (const option of options) {
      const chip = el("button", "topic-chip", option.label);
      chip.type = "button";
      chip.setAttribute("aria-pressed", String(selectedTopics.has(option.key)));
      chip.addEventListener("click", () => {
        if (selectedTopics.has(option.key)) {
          selectedTopics.delete(option.key);
        } else {
          selectedTopics.add(option.key);
        }
        void render(false);
      });
      topicRail.append(chip);
    }

    if (selectedTopics.size > 0) {
      const clearChip = el("button", "topic-chip", "Clear topics");
      clearChip.type = "button";
      clearChip.addEventListener("click", () => {
        selectedTopics.clear();
        void render(false);
      });
      topicRail.append(clearChip);
    }
  }

  function renderSyncBanner(feeds: FeedRecord[]) {
    const failing = feeds.filter((f) => f.lastErrorCode);
    if (failing.length === 0) {
      syncBanner.hidden = true;
      syncBanner.replaceChildren();
      return;
    }
    syncBanner.hidden = false;
    syncBanner.className = "sync-banner has-warning";
    const names = failing.map((f) => f.title).slice(0, 3).join(", ");
    const extra = failing.length > 3 ? ` +${failing.length - 3} more` : "";
    const msg = el(
      "span",
      "",
      `${failing.length} ${failing.length === 1 ? "source" : "sources"} couldn't refresh (${names}${extra}). Showing cached dispatches.`,
    );
    const manageLink = el("button", "", "Inspect sources");
    manageLink.type = "button";
    manageLink.addEventListener("click", () => openManageSheet());
    syncBanner.replaceChildren(msg, manageLink);
  }

  function renderEmptyWelcome() {
    emptyState.hidden = false;
    emptyState.replaceChildren();
    ledger.replaceChildren();
    folioFooter.hidden = true;

    const heading = el("h1", "", "Your evening dispatch ledger.");
    const copy = el(
      "p",
      "",
      "Paste any Substack, blog, or RSS URL to begin. Everything is cached locally in your browser—no login, no server database, and no unread badge counts.",
    );

    const form = el("form", "inline-form");
    const input = el("input");
    input.type = "text";
    input.inputMode = "url";
    input.placeholder = "construction-physics.com";
    input.setAttribute("aria-label", "Website or feed URL");
    input.required = true;
    const submit = el("button", "btn btn-primary", "Subscribe");
    submit.type = "submit";
    form.append(input, submit);

    const errLine = el("p", "add-dialog-error");
    errLine.hidden = true;

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      errLine.hidden = true;
      submit.disabled = true;
      submit.textContent = "Finding feed…";
      try {
        const res = await subscribeToUrl(db, input.value);
        showToast(`Subscribed to ${res.feed.title} (${res.itemCount} dispatches).`);
        await render();
      } catch (err) {
        errLine.textContent = err instanceof Error ? err.message : "Could not add feed.";
        errLine.hidden = false;
      } finally {
        submit.disabled = false;
        submit.textContent = "Subscribe";
      }
    });

    const actions = el("div", "empty-actions");
    const starterBtn = el("button", "btn btn-quiet", "Load 5 starter feeds");
    starterBtn.type = "button";
    starterBtn.addEventListener("click", async () => {
      starterBtn.disabled = true;
      starterBtn.textContent = "Loading feeds…";
      let loaded = 0;
      for (const url of STARTER_FEEDS) {
        try {
          await subscribeToUrl(db, url);
          loaded++;
        } catch {
          // Continue through remaining starter feeds.
        }
      }
      showToast(`Loaded ${loaded} of ${STARTER_FEEDS.length} starter feeds.`);
      await render();
    });

    const opmlLabel = el("label", "btn btn-quiet file-btn", "Import OPML");
    const opmlInput = el("input");
    opmlInput.type = "file";
    opmlInput.accept = ".opml,.xml,text/xml,application/xml";
    opmlInput.hidden = true;
    opmlInput.addEventListener("change", () => void handleOpmlFile(opmlInput));
    opmlLabel.append(opmlInput);

    actions.append(starterBtn, opmlLabel);
    const hint = el(
      "p",
      "empty-hint",
      "Starter pack includes Construction Physics, GameDiscoverCo, Tedium, Quanta Magazine, and Ars Technica.",
    );

    emptyState.append(heading, copy, form, errLine, actions, hint);
  }

  function renderLedger(items: ItemRecord[]) {
    emptyState.hidden = true;
    ledger.replaceChildren();
    folioFooter.hidden = false;

    if (items.length === 0) {
      const msg = el("div", "empty-state");
      const h = el(
        "h1",
        "",
        viewMode === "saved"
          ? "No saved dispatches yet."
          : viewMode === "unread"
          ? "All caught up for now."
          : "No dispatches match this filter.",
      );
      const p = el(
        "p",
        "",
        viewMode === "saved"
          ? "Bookmark any dispatch while reading to keep it here permanently."
          : "Switch back to All or choose another source above.",
      );
      const resetBtn = el("button", "btn btn-quiet", "Clear filters");
      resetBtn.type = "button";
      resetBtn.addEventListener("click", () => {
        viewMode = "all";
        activeFeedId = undefined;
        selectedTopics.clear();
        keywordQuery = "";
        keywordInput.value = "";
        updateViewTabs();
        void render();
      });
      const actions = el("div", "empty-actions");
      actions.append(resetBtn);
      msg.append(h, p, actions);
      ledger.append(msg);
      return;
    }

    const now = new Date();
    const nowMs = now.getTime();
    const groups = new Map<string, { label: string; items: ItemRecord[] }>();

    for (const item of items) {
      const parsed = Date.parse(item.publishedAt);
      const date = Number.isFinite(parsed) ? new Date(parsed) : now;
      const key = formatDayKey(date);
      if (!groups.has(key)) {
        groups.set(key, { label: formatDayLabel(date, now), items: [] });
      }
      groups.get(key)!.items.push(item);
    }

    for (const [key, group] of groups) {
      const section = el("section", "day-group");
      section.dataset.day = key;
      const header = el("div", "day-heading");
      header.append(el("h2", "", group.label));
      section.append(header);

      const list = el("ul", "day-list");
      for (const item of group.items) {
        const state = rowState(item);
        const li = el("li", `dispatch-row is-${state}`);
        if (item.id === activeItemId) li.classList.add("is-active");
        li.dataset.itemId = item.id;

        const glyphWrap = el("span", "dispatch-glyph");
        glyphWrap.title =
          state === "saved"
            ? "Saved"
            : state === "truncated"
            ? "Excerpt or teaser only"
            : state === "unread"
            ? "Unread"
            : "Read";
        glyphWrap.innerHTML = stateGlyphSvg(state);

        const main = el("div", "dispatch-main");
        const titleBtn = el("button", "dispatch-title-btn", item.title);
        titleBtn.type = "button";
        titleBtn.addEventListener("click", () => {
          lastTriggerEl = titleBtn;
          void openReadingSheet(item.id);
        });

        const meta = el("div", "dispatch-meta");
        const pub = el("span", "dispatch-publisher");
        const dot = el("span", "signal-dot");
        dot.style.setProperty("--dot-color", signalColor(item.feedId));
        pub.append(dot, el("span", "", item.publisher));
        meta.append(pub);

        if (item.author && item.author.toLowerCase() !== item.publisher.toLowerCase()) {
          meta.append(el("span", "dispatch-dot-sep", "·"), el("span", "", item.author));
        }
        const readMin = estimateReadMinutes(item);
        if (readMin !== null) {
          meta.append(el("span", "dispatch-dot-sep", "·"), el("span", "", `${readMin} min`));
        }
        meta.append(
          el("span", "dispatch-dot-sep", "·"),
          el("span", "", formatRelativeTime(item.publishedAt, nowMs)),
        );
        if (item.isTruncated || !item.bodyHtml) {
          meta.append(el("span", "dispatch-dot-sep", "·"), el("span", "dispatch-flag", "excerpt"));
        }

        main.append(titleBtn, meta);
        if (item.excerpt) {
          main.append(el("p", "dispatch-excerpt", item.excerpt));
        }

        const actions = el("div", "dispatch-actions");
        if (!previewStation) {
          const saveBtn = el("button", "icon-btn");
          saveBtn.type = "button";
          saveBtn.title = item.savedAt ? "Remove bookmark" : "Save dispatch";
          saveBtn.setAttribute("aria-label", saveBtn.title);
          saveBtn.setAttribute("aria-pressed", String(item.savedAt !== null));
          saveBtn.innerHTML = item.savedAt ? ICONS.bookmarkFilled : ICONS.bookmark;
          saveBtn.addEventListener("click", async () => {
            await toggleItemSaved(db, item.id);
            await render();
          });

          const readBtn = el("button", "icon-btn");
          readBtn.type = "button";
          readBtn.title = item.readAt ? "Mark unread" : "Mark read";
          readBtn.setAttribute("aria-label", readBtn.title);
          readBtn.setAttribute("aria-pressed", String(item.readAt !== null));
          readBtn.innerHTML = item.readAt ? ICONS.checkCircle : ICONS.circle;
          readBtn.addEventListener("click", async () => {
            await markItemRead(db, item.id, item.readAt === null);
            await render();
          });

          actions.append(saveBtn, readBtn);
        }
        li.append(glyphWrap, main, actions);
        list.append(li);
      }

      section.append(list);
      ledger.append(section);
    }
  }

  function renderManageSources(feeds: FeedRecord[]) {
    manageFeeds.replaceChildren();
    if (feeds.length === 0) {
      manageFeeds.append(el("p", "manage-help", "No subscriptions yet."));
      return;
    }

    for (const feed of feeds) {
      const row = el("div", "source-item");
      const info = el("div", "source-item-info");

      const title = el("div", "source-item-title");
      const dot = el("span", feed.lastErrorCode ? "signal-dot is-error" : "signal-dot");
      if (!feed.lastErrorCode) dot.style.setProperty("--dot-color", signalColor(feed.id));
      title.append(dot, el("span", "", feed.title || feed.feedUrl));

      const url = el("div", "source-item-url", feed.feedUrl);
      const meta = el(
        "div",
        "source-item-meta",
        `${feed.format.toUpperCase()} · cache ${feed.lastCacheStatus ?? "-"} · ${formatClockTime(feed.lastSuccessAt)}`,
      );
      info.append(title, url, meta);

      if (feed.lastErrorCode) {
        const err = el(
          "div",
          "source-item-error",
          humanErrorHint(feed.lastErrorCode, feed.lastErrorMessage),
        );
        info.append(err);
      }

      const actions = el("div", "source-item-actions");
      const refBtn = el("button", "icon-btn");
      refBtn.type = "button";
      refBtn.title = `Refresh ${feed.title}`;
      refBtn.setAttribute("aria-label", refBtn.title);
      refBtn.innerHTML = ICONS.refresh;
      refBtn.addEventListener("click", async () => {
        refBtn.disabled = true;
        const result = await refreshFeed(db, feed.id, { force: true });
        refBtn.disabled = false;
        showToast(
          result.status === "not_modified"
            ? `${feed.title}: unchanged (304).`
            : result.status === "updated"
            ? `${feed.title}: updated (${result.itemCount} dispatches).`
            : `${feed.title}: ${result.errorMessage ?? result.errorCode}`,
        );
        await render();
      });

      const delBtn = el("button", "icon-btn");
      delBtn.type = "button";
      delBtn.title = `Remove ${feed.title}`;
      delBtn.setAttribute("aria-label", delBtn.title);
      delBtn.innerHTML = ICONS.trash;
      delBtn.addEventListener("click", async () => {
        await removeFeed(db, feed.id);
        if (activeFeedId === feed.id) activeFeedId = undefined;
        showToast(`Removed ${feed.title}.`);
        await render();
      });

      actions.append(refBtn, delBtn);
      row.append(info, actions);
      manageFeeds.append(row);
    }
  }

  function renderStationBanner() {
    if (!previewStation) {
      stationBanner.hidden = true;
      stationBanner.replaceChildren();
      return;
    }
    stationBanner.hidden = false;
    const info = el("div", "station-banner-info");
    info.append(
      el("div", "station-banner-title", previewStation.pack.title),
      el(
        "div",
        "station-banner-sub",
        previewStation.loading
          ? `Loading ${previewStation.pack.feeds.length} shared feeds without changing your local library…`
          : `Previewing ${previewStation.pack.feeds.length} shared feeds. Your IndexedDB subscriptions are untouched.`,
      ),
    );

    const actions = el("div", "station-banner-actions");
    const importBtn = el("button", "btn btn-primary", "Import new feeds");
    importBtn.type = "button";
    importBtn.addEventListener("click", async () => {
      if (!previewStation) return;
      importBtn.disabled = true;
      importBtn.textContent = "Importing…";
      const existingIds = new Set((await listFeeds(db)).map((f) => f.id));
      const toAdd = previewStation.pack.feeds.filter((url) => !existingIds.has(url));
      let added = 0;
      for (const url of toAdd) {
        try {
          await subscribeToUrl(db, url);
          added++;
        } catch {
          // Continue importing remaining feeds.
        }
      }
      previewStation = null;
      activeFeedId = undefined;
      history.replaceState(null, "", window.location.pathname + window.location.search);
      showToast(
        toAdd.length === 0
          ? "All feeds in this station are already in your folio."
          : `Imported ${added} new ${added === 1 ? "feed" : "feeds"}.`,
      );
      await render();
    });

    const exitBtn = el("button", "btn btn-quiet", "Exit preview");
    exitBtn.type = "button";
    exitBtn.addEventListener("click", () => {
      previewStation = null;
      activeFeedId = undefined;
      history.replaceState(null, "", window.location.pathname + window.location.search);
      void render();
    });

    actions.append(importBtn, exitBtn);
    stationBanner.replaceChildren(info, actions);
  }

  async function updateShareUrlPreview() {
    const feeds = previewStation ? previewStation.pack.feeds : (await listFeeds(db)).map((f) => f.feedUrl);
    if (feeds.length === 0) {
      shareUrlOutput.value = "";
      shareMeta.textContent = "Subscribe to at least one feed first.";
      shareMeta.className = "share-meta";
      shareCopyBtn.disabled = true;
      return;
    }
    const share = await buildStationShareUrl(window.location.origin, window.location.pathname, {
      title: shareTitleInput.value || "Shared station",
      feeds,
    });
    shareUrlOutput.value = share.url;
    shareCopyBtn.disabled = false;
    shareMeta.textContent = share.overSafeLength
      ? `${share.feedCount} feeds · ${share.length} chars (over 2,000 — some chat apps may truncate)`
      : `${share.feedCount} feeds · ${share.length} chars · ready to share`;
    shareMeta.className = share.overSafeLength ? "share-meta is-long" : "share-meta";
  }

  async function openShareDialog() {
    if (!shareTitleInput.value) {
      shareTitleInput.value = previewStation?.pack.title || "Morning Dial";
    }
    await updateShareUrlPreview();
    shareDialog.showModal();
    shareTitleInput.select();
  }

  async function loadStationFromHash(hash: string) {
    if (!hash.startsWith("#v1.")) return false;
    const pack = await decodeStation(hash);
    if (!pack) {
      showToast("That station share link could not be decoded or contains no valid public feeds.");
      return false;
    }

    previewStation = { pack, feeds: [], items: [], loading: true };
    activeFeedId = undefined;
    viewMode = "all";
    updateViewTabs();
    await render();

    const loaded = await fetchTransientStation(db, pack.feeds);
    const nowMs = Date.now();
    const feeds: FeedRecord[] = [];
    const items: ItemRecord[] = [];

    for (const entry of loaded) {
      if (entry.ok) {
        feeds.push({
          id: entry.feedUrl,
          feedUrl: entry.feedUrl,
          title: entry.feed.title || entry.feedUrl,
          siteUrl: entry.feed.siteUrl,
          format: entry.feed.format,
          etag: null,
          lastModified: null,
          lastFetchedAt: nowMs,
          lastSuccessAt: nowMs,
          lastCacheStatus: null,
          lastErrorCode: null,
          lastErrorMessage: null,
          consecutiveErrors: 0,
          nextAllowedAt: 0,
          createdAt: nowMs,
        });
        for (const item of entry.feed.items) {
          items.push({
            ...item,
            id: `${entry.feedUrl}::${item.externalId}`,
            feedId: entry.feedUrl,
            firstSeenAt: nowMs,
            readAt: null,
            savedAt: null,
          });
        }
      } else {
        feeds.push({
          id: entry.feedUrl,
          feedUrl: entry.feedUrl,
          title: entry.feedUrl,
          siteUrl: "",
          format: "xml",
          etag: null,
          lastModified: null,
          lastFetchedAt: nowMs,
          lastSuccessAt: null,
          lastCacheStatus: null,
          lastErrorCode: entry.errorCode as FeedRecord["lastErrorCode"],
          lastErrorMessage: entry.errorMessage,
          consecutiveErrors: 1,
          nextAllowedAt: 0,
          createdAt: nowMs,
        });
      }
    }

    items.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
    // Guard against exiting preview while fetches were in flight.
    if (previewStation && previewStation.pack === pack) {
      previewStation = { pack, feeds, items, loading: false };
      await render();
    }
    return true;
  }

  function updateSheetControls(item: ItemRecord) {
    const isPreview = previewStation !== null;
    sheetSaveBtn.hidden = isPreview;
    sheetReadBtn.hidden = isPreview;
    sheetSaveBtn.innerHTML = item.savedAt ? ICONS.bookmarkFilled : ICONS.bookmark;
    sheetSaveBtn.setAttribute("aria-pressed", String(item.savedAt !== null));
    sheetSaveBtn.title = item.savedAt ? "Remove bookmark (s)" : "Save dispatch (s)";

    sheetReadBtn.innerHTML = item.readAt ? ICONS.checkCircle : ICONS.circle;
    sheetReadBtn.setAttribute("aria-pressed", String(item.readAt !== null));
    sheetReadBtn.title = item.readAt ? "Mark unread (m)" : "Mark read (m)";

    const idx = visibleItems.findIndex((candidate) => candidate.id === item.id);
    const prev = idx > 0 ? visibleItems[idx - 1] : null;
    const next = idx >= 0 && idx < visibleItems.length - 1 ? visibleItems[idx + 1] : null;

    sheetPrevBtn.disabled = !prev;
    sheetPrevBtn.innerHTML = `${ICONS.arrowLeft}<span></span>`;
    (sheetPrevBtn.lastElementChild as HTMLElement).textContent = prev ? prev.title : "Newest dispatch";

    sheetNextBtn.disabled = !next;
    sheetNextBtn.innerHTML = `<span></span>${ICONS.arrowRight}`;
    (sheetNextBtn.firstElementChild as HTMLElement).textContent = next ? next.title : "End of folio";
  }

  async function openReadingSheet(itemId: string) {
    const item = visibleItems.find((candidate) => candidate.id === itemId);
    if (!item) return;

    closeManageSheet(false);
    activeItemId = item.id;

    // Auto-mark read when opening (skip persisting in shared-station preview mode).
    if (!previewStation && item.readAt === null) {
      item.readAt = Date.now();
      await markItemRead(db, item.id, true, item.readAt);
    }

    sheetDot.style.setProperty("--dot-color", signalColor(item.feedId));
    sheetPublisher.textContent = item.publisher;
    sheetTitle.textContent = item.title;

    const dateLabel = formatClockTime(Date.parse(item.publishedAt));
    const readMin = estimateReadMinutes(item);
    const parts = [item.author, dateLabel, readMin ? `${readMin} min read` : null].filter(Boolean);
    sheetMeta.textContent = parts.join(" · ");
    sheetExternal.href = item.url;

    const hasInlineImage = item.bodyHtml.includes("<img");
    if (item.image && !hasInlineImage) {
      const heroImg = document.createElement("img");
      heroImg.src = item.image;
      heroImg.alt = "";
      heroImg.loading = "lazy";
      heroImg.referrerPolicy = "no-referrer";
      sheetHero.replaceChildren(heroImg);
      sheetHero.hidden = false;
    } else {
      sheetHero.hidden = true;
      sheetHero.replaceChildren();
    }

    if (item.bodyHtml) {
      // bodyHtml is strictly allowlist-sanitized by src/feeds/sanitize.ts before persisting.
      sheetBody.innerHTML = item.bodyHtml;
    } else if (item.excerpt) {
      const p = el("p", "", item.excerpt);
      sheetBody.replaceChildren(p);
    } else {
      sheetBody.replaceChildren();
    }

    if (item.isTruncated || !item.bodyHtml) {
      sheetTeaser.hidden = false;
      sheetTeaserCopy.textContent = item.isTruncated
        ? `This feed only publishes a preview from ${item.domain}. Read the complete issue at the source.`
        : `No full article text was included in this feed item from ${item.domain}.`;
      sheetTeaserLink.href = item.url;
      sheetTeaserLink.textContent = `Open original at ${item.domain}`;
    } else {
      sheetTeaser.hidden = true;
    }

    updateSheetControls(item);
    backdrop.hidden = false;
    readingSheet.hidden = false;
    sheetScroll.scrollTop = 0;

    requestAnimationFrame(() => {
      backdrop.classList.add("is-open");
      readingSheet.classList.add("is-open");
      sheetCloseBtn.focus();
    });

    // Update row active/read glyph behind the sheet.
    await render(false);
  }

  function closeReadingSheet(restoreFocus = true) {
    if (readingSheet.hidden) return;
    activeItemId = null;
    readingSheet.classList.remove("is-open");
    backdrop.classList.remove("is-open");
    window.setTimeout(() => {
      readingSheet.hidden = true;
      if (manageSheet.hidden) backdrop.hidden = true;
    }, 220);
    if (restoreFocus) {
      lastTriggerEl?.focus();
    }
    void render(false);
  }

  function openManageSheet() {
    closeReadingSheet(false);
    renderManageSources(currentFeeds);
    backdrop.hidden = false;
    manageSheet.hidden = false;
    requestAnimationFrame(() => {
      backdrop.classList.add("is-open");
      manageSheet.classList.add("is-open");
      manageCloseBtn.focus();
    });
  }

  function closeManageSheet(hideBackdrop = true) {
    if (manageSheet.hidden) return;
    manageSheet.classList.remove("is-open");
    if (hideBackdrop) backdrop.classList.remove("is-open");
    window.setTimeout(() => {
      manageSheet.hidden = true;
      if (hideBackdrop && readingSheet.hidden) backdrop.hidden = true;
    }, 220);
  }

  function openAddDialog() {
    addError.hidden = true;
    addDialog.showModal();
    addInput.focus();
  }

  async function render(updateScroll = true) {
    const prevScroll = window.scrollY;
    renderStationBanner();

    if (previewStation) {
      currentFeeds = previewStation.feeds;
      shareBtn.hidden = previewStation.pack.feeds.length === 0;
      renderSourceRail(currentFeeds);
      renderSyncBanner(currentFeeds);
      const baseItems = previewStation.items.filter((item) =>
        activeFeedId ? item.feedId === activeFeedId : true
      );
      renderFilterRail(baseItems, previewStation.pack.feeds.length > 0);
      visibleItems = filterItemsByTopicAndQuery(baseItems, selectedTopics, keywordQuery).slice(0, 250);
      if (previewStation.loading && visibleItems.length === 0) {
        emptyState.hidden = true;
        ledger.replaceChildren(el("p", "empty-hint", "Tuning shared station feeds…"));
        folioFooter.hidden = true;
      } else {
        renderLedger(visibleItems);
      }
      if (updateScroll) window.scrollTo({ top: prevScroll });
      return;
    }

    currentFeeds = await listFeeds(db);
    shareBtn.hidden = currentFeeds.length === 0;
    renderSourceRail(currentFeeds);
    renderSyncBanner(currentFeeds);

    if (currentFeeds.length === 0) {
      visibleItems = [];
      renderFilterRail([], false);
      renderEmptyWelcome();
      return;
    }

    const baseItems = await listItems(db, {
      feedId: activeFeedId,
      unreadOnly: viewMode === "unread",
      savedOnly: viewMode === "saved",
    });
    renderFilterRail(baseItems, true);
    visibleItems = filterItemsByTopicAndQuery(baseItems, selectedTopics, keywordQuery).slice(0, 250);
    renderLedger(visibleItems);
    if (!manageSheet.hidden) renderManageSources(currentFeeds);
    if (updateScroll) window.scrollTo({ top: prevScroll });
  }

  async function runRefresh(force: boolean) {
    if (isRefreshing || currentFeeds.length === 0) return;
    isRefreshing = true;
    refreshBtn.disabled = true;
    refreshIcon.classList.add("is-spinning");
    try {
      const results = await refreshAllFeeds(db, { force });
      if (force) {
        const updated = results.filter((r) => r.status === "updated").length;
        const unchanged = results.filter((r) => r.status === "not_modified").length;
        const failed = results.filter((r) => r.status === "error").length;
        showToast(
          `Refreshed: ${updated} updated, ${unchanged} unchanged${failed ? `, ${failed} failed` : ""}.`,
        );
      }
      await render();
    } finally {
      isRefreshing = false;
      refreshBtn.disabled = false;
      refreshIcon.classList.remove("is-spinning");
    }
  }

  async function handleOpmlFile(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    const text = await file.text();
    const urls = parseOpmlUrls(text);
    if (urls.length === 0) {
      showToast("No feed URLs found in that OPML file.");
      return;
    }
    showToast(`Importing ${urls.length} feeds…`);
    let added = 0;
    for (const url of urls) {
      try {
        await subscribeToUrl(db, url);
        added++;
      } catch {
        // Keep importing remaining feeds.
      }
    }
    showToast(`Imported ${added} of ${urls.length} feeds.`);
    await render();
  }

  // ── Event bindings ────────────────────────────────────────────────────────
  document.getElementById("brand-reset")?.addEventListener("click", (e) => {
    e.preventDefault();
    viewMode = "all";
    activeFeedId = undefined;
    selectedTopics.clear();
    keywordQuery = "";
    keywordInput.value = "";
    updateViewTabs();
    window.scrollTo({ top: 0, behavior: "smooth" });
    void render();
  });

  keywordInput.addEventListener("input", () => {
    keywordQuery = keywordInput.value;
    void render(false);
  });
  keywordInput.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (keywordInput.value) {
        keywordInput.value = "";
        keywordQuery = "";
        void render(false);
      } else {
        keywordInput.blur();
      }
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      viewMode = btn.dataset.view as ViewMode;
      updateViewTabs();
      void render();
    });
  });

  shareBtn.addEventListener("click", () => void openShareDialog());
  document.getElementById("manage-share")?.addEventListener("click", () => {
    closeManageSheet();
    void openShareDialog();
  });
  shareCloseBtn.addEventListener("click", () => shareDialog.close());
  shareTitleInput.addEventListener("input", () => void updateShareUrlPreview());
  shareCopyBtn.addEventListener("click", async () => {
    if (!shareUrlOutput.value) return;
    try {
      await navigator.clipboard.writeText(shareUrlOutput.value);
      showToast("Station share link copied.");
    } catch {
      shareUrlOutput.select();
      showToast("Select and copy the URL above.");
    }
  });

  refreshBtn.addEventListener("click", () => {
    if (previewStation) {
      void loadStationFromHash(window.location.hash);
    } else {
      void runRefresh(true);
    }
  });
  document.getElementById("btn-manage")?.addEventListener("click", () => openManageSheet());
  document.getElementById("btn-add")?.addEventListener("click", () => openAddDialog());

  backdrop.addEventListener("click", () => {
    closeReadingSheet();
    closeManageSheet();
  });
  sheetCloseBtn.addEventListener("click", () => closeReadingSheet());
  manageCloseBtn.addEventListener("click", () => closeManageSheet());
  addCloseBtn.addEventListener("click", () => addDialog.close());

  sheetSizeBtn.addEventListener("click", () => {
    const order: ReaderSize[] = ["small", "medium", "large"];
    readerSize = order[(order.indexOf(readerSize) + 1) % order.length];
    document.documentElement.dataset.readerSize = readerSize;
    try {
      localStorage.setItem(READER_SIZE_KEY, readerSize);
    } catch {
      // Ignore.
    }
    showToast(`Text size: ${readerSize}`);
  });

  sheetSaveBtn.addEventListener("click", async () => {
    if (!activeItemId) return;
    const saved = await toggleItemSaved(db, activeItemId);
    const item = visibleItems.find((c) => c.id === activeItemId);
    if (item) {
      item.savedAt = saved ? Date.now() : null;
      updateSheetControls(item);
    }
    await render(false);
  });

  sheetReadBtn.addEventListener("click", async () => {
    if (!activeItemId) return;
    const item = visibleItems.find((c) => c.id === activeItemId);
    if (!item) return;
    const nextRead = item.readAt === null;
    await markItemRead(db, item.id, nextRead);
    item.readAt = nextRead ? Date.now() : null;
    updateSheetControls(item);
    await render(false);
  });

  sheetPrevBtn.addEventListener("click", () => {
    if (!activeItemId) return;
    const idx = visibleItems.findIndex((c) => c.id === activeItemId);
    if (idx > 0) void openReadingSheet(visibleItems[idx - 1].id);
  });

  sheetNextBtn.addEventListener("click", () => {
    if (!activeItemId) return;
    const idx = visibleItems.findIndex((c) => c.id === activeItemId);
    if (idx >= 0 && idx < visibleItems.length - 1) void openReadingSheet(visibleItems[idx + 1].id);
  });

  addForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    addError.hidden = true;
    addSubmit.disabled = true;
    addSubmit.textContent = "Finding feed…";
    try {
      const res = await subscribeToUrl(db, addInput.value);
      addInput.value = "";
      addDialog.close();
      showToast(`Subscribed to ${res.feed.title} (${res.itemCount} dispatches).`);
      await render();
    } catch (err) {
      addError.textContent = err instanceof Error ? err.message : "Could not subscribe.";
      addError.hidden = false;
    } finally {
      addSubmit.disabled = false;
      addSubmit.textContent = "Subscribe";
    }
  });

  document.getElementById("import-opml")?.addEventListener("change", (e) => {
    void handleOpmlFile(e.target as HTMLInputElement);
  });
  document.getElementById("export-opml")?.addEventListener("click", async () => {
    downloadBlob("openband-rss.opml", "text/x-opml;charset=utf-8", await exportOpml(db));
  });
  document.getElementById("export-json")?.addEventListener("click", async () => {
    downloadBlob("openband-rss.json", "application/json;charset=utf-8", await exportSubscriptionsJson(db));
  });

  const settings = await getSettings(db);
  proxyInput.value = settings.proxyBaseUrl;
  proxyForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    await setProxyBaseUrl(db, proxyInput.value);
    showToast(
      proxyInput.value.trim()
        ? `Proxy override saved: ${proxyInput.value.trim()}`
        : "Using same-origin /api proxy.",
    );
  });

  // ── Keyboard shortcuts (j / k / m / s / o / a / Esc) ──────────────────────
  window.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable)
    ) {
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;

    if (event.key === "Escape") {
      if (!readingSheet.hidden) closeReadingSheet();
      else if (!manageSheet.hidden) closeManageSheet();
      return;
    }
    if (addDialog.open || shareDialog.open) return;

    if (event.key === "a") {
      event.preventDefault();
      openAddDialog();
      return;
    }
    if (event.key === "/" && !filterRailWrap.hidden) {
      event.preventDefault();
      keywordInput.focus();
      return;
    }

    if (visibleItems.length === 0) return;

    if (event.key === "j" || event.key === "k") {
      event.preventDefault();
      const idx = activeItemId ? visibleItems.findIndex((c) => c.id === activeItemId) : -1;
      const nextIdx = event.key === "j"
        ? Math.min(visibleItems.length - 1, idx + 1)
        : Math.max(0, idx <= 0 ? 0 : idx - 1);
      const nextItem = visibleItems[nextIdx];
      if (!readingSheet.hidden || event.key === "j" || idx !== -1) {
        void openReadingSheet(nextItem.id);
      }
      return;
    }

    if (!activeItemId) return;
    if (event.key === "m") {
      if (previewStation) return;
      event.preventDefault();
      sheetReadBtn.click();
    } else if (event.key === "s") {
      if (previewStation) return;
      event.preventDefault();
      sheetSaveBtn.click();
    } else if (event.key === "o") {
      event.preventDefault();
      window.open(sheetExternal.href, "_blank", "noopener,noreferrer");
    }
  });

  window.addEventListener("hashchange", () => {
    if (window.location.hash.startsWith("#v1.")) {
      void loadStationFromHash(window.location.hash);
    } else if (previewStation) {
      previewStation = null;
      activeFeedId = undefined;
      void render();
    }
  });

  // Boot into shared station preview if #v1. fragment is present; otherwise instant cache-first render.
  if (window.location.hash.startsWith("#v1.")) {
    const loaded = await loadStationFromHash(window.location.hash);
    if (!loaded) {
      await render();
    }
  } else {
    await render();
    if (currentFeeds.length > 0) {
      void runRefresh(false);
    }
  }
}

void boot();
