/** Minimal unstyled verification harness for the RSS core, IndexedDB store, and conditional sync. */
import {
  exportOpml,
  getSettings,
  listFeeds,
  listItems,
  markItemRead,
  openReaderDB,
  removeFeed,
  setProxyBaseUrl,
  toggleItemSaved,
} from "./db.ts";
import { refreshAllFeeds, refreshFeed, subscribeToUrl } from "./sync.ts";

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

async function boot() {
  const db = await openReaderDB();
  const statusEl = document.getElementById("status") as HTMLParagraphElement;
  const feedsEl = document.getElementById("feeds") as HTMLDivElement;
  const itemsEl = document.getElementById("items") as HTMLDivElement;
  const itemCountEl = document.getElementById("item-count") as HTMLSpanElement;
  const form = document.getElementById("subscribe-form") as HTMLFormElement;
  const urlInput = document.getElementById("feed-url") as HTMLInputElement;
  const proxyInput = document.getElementById("proxy-base") as HTMLInputElement;

  const settings = await getSettings(db);
  proxyInput.value = settings.proxyBaseUrl;

  let activeFeedId: string | undefined;

  async function render() {
    const feeds = await listFeeds(db);
    feedsEl.replaceChildren();
    if (feeds.length === 0) {
      feedsEl.append(el("p", "No feeds subscribed yet."));
    } else {
      const list = el("ul");
      for (const feed of feeds) {
        const li = el("li");
        const titleBtn = el("button", feed.title || feed.feedUrl);
        titleBtn.type = "button";
        titleBtn.addEventListener("click", () => {
          activeFeedId = activeFeedId === feed.id ? undefined : feed.id;
          void render();
        });
        const meta = el(
          "span",
          ` [${feed.format}] cache=${feed.lastCacheStatus ?? "-"} etag=${feed.etag ?? "-"}` +
            (feed.lastErrorCode ? ` ERROR=${feed.lastErrorCode}: ${feed.lastErrorMessage}` : ""),
        );
        const refreshBtn = el("button", "Refresh");
        refreshBtn.type = "button";
        refreshBtn.addEventListener("click", async () => {
          statusEl.textContent = `Refreshing ${feed.title}...`;
          const res = await refreshFeed(db, feed.id, { force: true });
          statusEl.textContent = JSON.stringify(res);
          await render();
        });
        const removeBtn = el("button", "Remove");
        removeBtn.type = "button";
        removeBtn.addEventListener("click", async () => {
          await removeFeed(db, feed.id);
          if (activeFeedId === feed.id) activeFeedId = undefined;
          await render();
        });
        li.append(titleBtn, meta, " ", refreshBtn, " ", removeBtn);
        list.append(li);
      }
      feedsEl.append(list);
    }

    const items = await listItems(db, { feedId: activeFeedId, limit: 100 });
    itemCountEl.textContent = String(items.length);
    itemsEl.replaceChildren();
    for (const item of items) {
      const article = el("article");
      const heading = el("h3");
      const link = el("a", item.title);
      link.href = item.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      heading.append(link);

      const meta = el(
        "small",
        `${item.publisher} | ${item.publishedAt} | read=${item.readAt ? "yes" : "no"} | saved=${item.savedAt ? "yes" : "no"}${item.isTruncated ? " | truncated-teaser" : ""}`,
      );
      const readBtn = el("button", item.readAt ? "Mark unread" : "Mark read");
      readBtn.type = "button";
      readBtn.addEventListener("click", async () => {
        await markItemRead(db, item.id, item.readAt === null);
        await render();
      });
      const saveBtn = el("button", item.savedAt ? "Unsave" : "Save");
      saveBtn.type = "button";
      saveBtn.addEventListener("click", async () => {
        await toggleItemSaved(db, item.id);
        await render();
      });
      const excerpt = el("p", item.excerpt);
      article.append(heading, meta, " ", readBtn, " ", saveBtn, excerpt);
      itemsEl.append(article);
    }
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    statusEl.textContent = "Subscribing...";
    try {
      const result = await subscribeToUrl(db, urlInput.value);
      urlInput.value = "";
      statusEl.textContent = `Subscribed to ${result.feed.title} (${result.itemCount} items).`;
      await render();
    } catch (err) {
      statusEl.textContent = err instanceof Error ? err.message : "Subscription failed.";
    }
  });

  document.getElementById("refresh-all")?.addEventListener("click", async () => {
    statusEl.textContent = "Refreshing all feeds...";
    const results = await refreshAllFeeds(db, { force: true });
    statusEl.textContent = JSON.stringify(results);
    await render();
  });

  document.getElementById("export-opml")?.addEventListener("click", async () => {
    const xml = await exportOpml(db);
    const blob = new Blob([xml], { type: "text/x-opml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "openband-rss.opml";
    a.click();
    URL.revokeObjectURL(url);
  });

  document.getElementById("save-proxy")?.addEventListener("click", async () => {
    await setProxyBaseUrl(db, proxyInput.value);
    statusEl.textContent = proxyInput.value.trim()
      ? `Saved proxy override: ${proxyInput.value.trim()}`
      : "Reset to same-origin /api.";
  });

  await render();
}

void boot();
