// A creator reference selects an ID at YouTube. It never selects a request host.
import { decodeXML } from "npm:entities@4.5.0";
import { XMLParser, XMLValidator } from "npm:fast-xml-parser@5.11.2";
import { Parser as HTMLParser } from "npm:htmlparser2@12.0.0";
import { publicFetch } from "./feeds.ts";

export class WatchError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const youtube = "https://www.youtube.com";
const hosts = new Set(["www.youtube.com"]);
const idChars =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";

function validId(value: unknown, size: number): value is string {
  return typeof value === "string" && value.length === size &&
    [...value].every((char) => idChars.includes(char));
}

function channelId(value: unknown): value is string {
  return validId(value, 24) && value.startsWith("UC");
}

function handle(value: string): boolean {
  return value.startsWith("@") && value.length <= 81 &&
    /^@[\p{L}\p{M}\p{N}_.·-]{1,40}$/u.test(value);
}

type Video = {
  id: string;
  channel_id: string;
  title: string;
  published: string;
  thumbnail: string;
};
type Feed = { name: string; videos: Video[] };
type FeedResult = { feed?: Feed; stale: boolean };
type Entry = {
  "yt:videoId"?: string;
  "yt:channelId"?: string;
  title?: string;
  published?: string;
};

const parser = new XMLParser({
  ignoreAttributes: false,
  parseTagValue: false,
  processEntities: false,
  isArray: (_key, path) => path === "feed.entry",
});

function parseUploads(raw: string, id: string): Feed {
  if (raw.includes("<!") && /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(raw)) {
    throw Error("Unsupported feed");
  }
  if (XMLValidator.validate(raw) !== true) throw Error("Invalid XML");
  const feed = parser.parse(raw).feed;
  const name = feed?.author?.name || feed?.title;
  if (
    feed?.["@_xmlns"] !== "http://www.w3.org/2005/Atom" ||
    ![id, id.slice(2)].includes(feed["yt:channelId"]) ||
    typeof name !== "string" || !name.trim()
  ) {
    throw Error("Unexpected channel");
  }
  const videos = new Map<string, Video>();
  for (const item of (feed.entry || []).slice(0, 50) as Entry[]) {
    const video = item?.["yt:videoId"];
    const creator = item?.["yt:channelId"];
    if (
      !validId(video, 11) ||
      (creator && creator !== id && creator !== id.slice(2)) ||
      typeof item.title !== "string" || !item.title.trim() ||
      typeof item.published !== "string"
    ) continue;
    const published = Date.parse(item.published);
    if (!Number.isFinite(published)) continue;
    videos.set(video, {
      id: video,
      channel_id: id,
      title: decodeXML(item.title.trim()).slice(0, 500),
      published: new Date(published).toISOString(),
      thumbnail: "https://i.ytimg.com/vi/" + video + "/mqdefault.jpg",
    });
  }
  return {
    name: decodeXML(name.trim()).slice(0, 140),
    videos: [...videos.values()],
  };
}

function channelFromPage(html: string): string | undefined {
  let id: string | undefined;
  const parser = new HTMLParser({
    onopentag(tag, attrs) {
      if (
        tag === "meta" && attrs.itemprop === "channelId" &&
        channelId(attrs.content)
      ) {
        id = attrs.content;
      } else if (
        tag === "link" && attrs.type === "application/rss+xml" && attrs.href
      ) {
        let url;
        try {
          url = new URL(attrs.href, youtube);
        } catch {
          return;
        }
        const candidate = url.searchParams.get("channel_id");
        if (
          url.origin === youtube && url.pathname === "/feeds/videos.xml" &&
          channelId(candidate)
        ) id = candidate;
      }
    },
  });
  parser.end(html);
  return id;
}

export function createWatchSource(fetcher = publicFetch) {
  const cache = new Map<string, FeedResult & { checked: number }>();
  const pending = new Map<string, Promise<FeedResult>>();

  async function load(url: URL, limit: number): Promise<string> {
    const response = await fetcher(url.href, {
      timeoutMs: 6000,
      limit,
      allowedHosts: hosts,
      allowURL: (next) =>
        next.origin === youtube && next.pathname === url.pathname &&
        next.search === url.search,
    });
    if (response.status !== 200) {
      throw new WatchError(
        response.status === 404 ? 404 : 502,
        "YouTube could not load this creator.",
      );
    }
    return new TextDecoder().decode(response.body);
  }

  function fetchChannel(id: string): Promise<FeedResult> {
    const cached = cache.get(id);
    if (
      cached && Date.now() - cached.checked < (cached.stale ? 120_000 : 900_000)
    ) return Promise.resolve(cached);
    const loading = pending.get(id);
    if (loading) return loading;
    const url = new URL("/feeds/videos.xml", youtube);
    url.searchParams.set("channel_id", id);
    const result = load(url, 1024 * 1024)
      .then((raw) => ({ feed: parseUploads(raw, id), stale: false }))
      .catch(() => ({ feed: cached?.feed, stale: true }))
      .then((result) => {
        cache.delete(id);
        cache.set(id, { ...result, checked: Date.now() });
        if (cache.size > 128) cache.delete(cache.keys().next().value!);
        return result;
      }).finally(() => pending.delete(id));
    pending.set(id, result);
    return result;
  }

  async function resolveWatchChannel(ref: string | null) {
    if (!ref || (!channelId(ref) && !handle(ref))) {
      throw new WatchError(400, "Enter a YouTube channel ID or @handle.");
    }
    let id = ref;
    if (!channelId(ref)) {
      const page = new URL(youtube);
      page.pathname = "/" + ref;
      let raw: string;
      try {
        raw = await load(page, 3_500_000);
      } catch (error) {
        if (error instanceof WatchError) throw error;
        throw new WatchError(
          502,
          "YouTube could not verify the handle. Try its channel ID.",
        );
      }
      const found = channelFromPage(raw);
      if (!found) {
        throw new WatchError(404, "Channel not found. Try its channel ID.");
      }
      id = found;
    }
    const { feed } = await fetchChannel(id);
    if (!feed) {
      throw new WatchError(
        502,
        "YouTube could not verify the channel's uploads. Try again shortly.",
      );
    }
    return { id, name: feed.name, ...(ref !== id ? { handle: ref } : {}) };
  }

  async function watchUploads(raw: string | null) {
    if (raw === null || raw.length > 32 * 25) {
      throw new WatchError(400, "Choose up to 32 YouTube channels.");
    }
    const ids = raw ? [...new Set(raw.split(","))] : [];
    if (ids.length > 32 || !ids.every(channelId)) {
      throw new WatchError(400, "Choose up to 32 valid YouTube channel IDs.");
    }
    const channels: { id: string; name: string }[] = [];
    const videos = new Map<string, Video>();
    const stale_channels: string[] = [];
    for (let offset = 0; offset < ids.length; offset += 4) {
      const batch = ids.slice(offset, offset + 4);
      const results = await Promise.all(batch.map(fetchChannel));
      for (const [i, result] of results.entries()) {
        const id = batch[i];
        if (result.stale) stale_channels.push(id);
        if (result.feed) {
          channels.push({ id, name: result.feed.name });
          for (const video of result.feed.videos) videos.set(video.id, video);
        }
      }
    }
    const ordered = [...videos.values()].sort((a, b) =>
      b.published.localeCompare(a.published) || b.id.localeCompare(a.id)
    );
    return { channels, videos: ordered, stale_channels };
  }

  return { resolveWatchChannel, watchUploads };
}

export const { resolveWatchChannel, watchUploads } = createWatchSource();
