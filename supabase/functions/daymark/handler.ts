import { validatePublic, withoutTags } from "./public-edition.js";
import { createHmac, timingSafeEqual } from "node:crypto";
import { lookup } from "./archives.ts";
import { AuthError, createAuth } from "./auth.ts";
import { isEditionDay, publicationWindow } from "./editor_rank.ts";
import { currentDay, publish } from "./editor.ts";
import { fetchFeed, normalizeURL } from "./feeds.ts";
import { readPublicArticle } from "./reader.ts";
import { database, StorageError, store, TOPICS, withDatabase } from "./storage.ts";
import type { Article, JobState } from "./storage.ts";
import { resolveWatchChannel, WatchError, watchUploads } from "./watch.ts";

import {
  followingList,
  readDecision,
  readProgress,
  recordProgress,
  saveDecisions,
  threadDetails,
  updateThread,
} from "./continuity.ts";

const VALID_TOPICS = new Set<string>(TOPICS);
const BODY_LIMIT = 32_768;
const REFRESH_LEASE = 165;
const ARCHIVE_LEASE = 35;
const LOCAL_ZONE = () => Deno.env.get("DAYMARK_TZ") || "America/New_York";

class RequestError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function matchesSecret(
  candidate: string | null,
  secret: string | undefined,
): boolean {
  if (!candidate || !secret) return false;
  const encoder = new TextEncoder();
  const first = encoder.encode(candidate);
  const second = encoder.encode(secret);
  return first.length === second.length && timingSafeEqual(first, second);
}

function authorizedCron(
  headers: Headers,
  secret: string | undefined,
): boolean {
  const timestamp = headers.get("X-Daymark-Cron-Time");
  if (
    !secret || !timestamp || !/^\d{10}$/.test(timestamp) ||
    Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 120
  ) return false;
  const signature = createHmac("sha256", secret)
    .update(`daymark:refresh:${timestamp}`)
    .digest("hex");
  return matchesSecret(headers.get("X-Daymark-Cron-Signature"), signature);
}

function response(
  data: unknown,
  status = 200,
  cookies: string[] = [],
): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
  });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(JSON.stringify(data), { status, headers });
}

function apiPath(url: URL): string {
  return url.pathname.replace(/^\/(?:functions\/v1\/)?daymark(?=\/)/, "");
}

function issueDate(input: string | null): string | undefined {
  if (input === null) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input)) {
    throw new RequestError(400, "Invalid edition date.");
  }
  const parsed = new Date(`${input}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.valueOf()) ||
    parsed.toISOString().slice(0, 10) !== input
  ) {
    throw new RequestError(400, "Invalid edition date.");
  }
  return input;
}

async function payloadOf(request: Request): Promise<Record<string, unknown>> {
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
      "application/json"
  ) {
    throw new RequestError(415, "Send a JSON request.");
  }
  const reader = request.body?.getReader();
  if (!reader) return {};
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > BODY_LIMIT) {
        await reader.cancel();
        throw new RequestError(413, "The request is too large.");
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  try {
    const data: unknown = text ? JSON.parse(text) : {};
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("invalid payload");
    }
    return data as Record<string, unknown>;
  } catch {
    throw new RequestError(400, "Send a JSON object.");
  }
}

async function refresh(scheduled = false): Promise<JobState> {
  const now = new Date();
  const zone = LOCAL_ZONE();
  const day = currentDay(zone, now);
  if (scheduled) {
    const { edition } = await store.edition(day, day);
    if (edition) {
      return {
        status: "done",
        day,
        edition: "existing",
        errors: [],
        feeds_checked: 0,
      };
    }
  }
  const key = "refresh";
  const token = await store.claimJob(
    key,
    { status: "running" },
    REFRESH_LEASE,
    false,
  );
  if (!token) return await store.job(key) || { status: "running" };

  try {
    const sources = await store.feeds();
    const errors = [];
    const checked = now.toISOString();
    // Limit the number of live responses being parsed together within the Edge
    // memory budget. Database writes commit per feed before edition selection.
    for (let start = 0; start < sources.length; start += 5) {
      const results = await Promise.all(
        sources.slice(start, start + 5).map(async (source) => {
          try {
            return { source, fetched: await fetchFeed(source, { now }) };
          } catch (error) {
            return {
              source,
              error: error instanceof Error
                ? error.message.slice(0, 200)
                : "Feed unavailable.",
            };
          }
        }),
      );
      for (const result of results) {
        if (result.fetched) {
          const { records, etag, modified } = result.fetched;
          await store.persistFeed(
            result.source.id,
            records,
            checked,
            null,
            etag,
            modified,
          );
        } else {
          const error = result.error || "Feed unavailable.";
          errors.push({ name: result.source.name, error });
          await store.persistFeed(result.source.id, null, checked, error);
        }
      }
    }
    const result = {
      status: "done",
      day,
      edition: await publish(day, now, zone),
      errors,
      feeds_checked: sources.length,
    };
    await store.finishJob(key, token, result, 1800);
    return result;
  } catch (error) {
    const result = {
      status: "error",
      error: "Could not build the edition. Check the function logs.",
    };
    const code = error instanceof Error && "code" in error &&
        typeof error.code === "string" && /^[A-Z0-9_]{3,40}$/.test(error.code)
      ? error.code
      : error instanceof Error && /^[A-Za-z]+Error$/.test(error.name)
      ? error.name
      : "unclassified";
    console.error("Openband feed refresh failed", code);
    await store.finishJob(key, token, result, 1800);
    return result;
  }
}

async function requiredArticle(id: number) {
  const article = await store.article(id);
  if (!article) throw new RequestError(404, "Article not found.");
  return article;
}

async function archive(article: Article, start: boolean) {
  if (article.snapshot) {
    return {
      status: "found",
      url: article.snapshot,
      provider: article.archive_provider,
    };
  }
  const key = `archive:${article.id}`;
  if (!start) return await store.job(key) || { status: "idle" };
  if (!article.paywalled || !article.resolved) {
    throw new RequestError(
      409,
      "Archive lookup is available for publishers listed in Sources.",
    );
  }
  const token = await store.claimJob(
    key,
    { status: "pending" },
    ARCHIVE_LEASE,
    true,
  );
  if (!token) return await store.job(key) || { status: "pending" };
  let result;
  try {
    result = await lookup(article.url);
  } catch {
    result = { status: "unavailable" };
  }
  await store.finishJob(
    key,
    token,
    result,
    ["found", "miss"].includes(result.status) ? 300 : 20,
    article.id,
  );
  return result;
}

async function readArticle(
  article: Awaited<ReturnType<typeof requiredArticle>>,
) {
  if (article.body && !article.preview) {
    return { status: "ready", source: "feed", html: article.body };
  }
  if (!article.resolved) return { status: "excerpt", reason: "unavailable" };
  if (!article.paywalled && !article.snapshot) {
    const html = await readPublicArticle(article.url, "publisher");
    return html
      ? { status: "ready", source: "publisher", html }
      : { status: "excerpt", reason: "unavailable" };
  }
  const saved = await archive(article, true);
  if (saved.status === "pending") return { status: "pending" };
  if (saved.status === "found" && "url" in saved && saved.url) {
    const html = await readPublicArticle(saved.url, "archive", article.url);
    return html
      ? { status: "ready", source: "archive", html, archive_url: saved.url }
      : { status: "excerpt", reason: "unavailable", archive_url: saved.url };
  }
  const reason = saved.status === "miss"
    ? "archive_miss"
    : saved.status === "timeout"
    ? "archive_timeout"
    : "archive_unavailable";
  return { status: "excerpt", reason };
}

function identifier(raw: string): number {
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RequestError(404, "Item not found.");
  }
  return value;
}

async function getData(path: string, url: URL): Promise<unknown> {
  if (path === "/api/reader/saved") return await store.illustratedBookmarks();
  const savedReaderItem = path.match(/^\/api\/reader\/saved\/([a-zA-Z0-9_-]{1,80})$/);
  if (savedReaderItem) return await store.illustratedBookmark(savedReaderItem[1]);
  if (path === "/api/reader/edition") return await store.illustratedEdition("news");
  if (path === "/api/reader/watch") return await store.illustratedEdition("watch");
  if (path === "/api/reader/channels") {
    return { channel: await resolveWatchChannel(url.searchParams.get("ref")) };
  }
  if (path === "/api/reader/uploads") return await watchUploads(url.searchParams.get("channels"));
  if (path === "/api/edition") {
    return await store.edition(
      issueDate(url.searchParams.get("date")),
      currentDay(LOCAL_ZONE()),
    );
  }
  if (path === "/api/recommendations") {
    const day = issueDate(url.searchParams.get("date"));
    if (!day || !isEditionDay(day) || day > currentDay(LOCAL_ZONE())) throw new RequestError(400, "Choose a published edition.");
    const raw = url.searchParams.get("exclude");
    const ids = raw ? raw.split(",") : [];
    if (ids.length > 90 || ids.some(id => !/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)))) {
      throw new RequestError(400, "Invalid recommendation exclusions.");
    }
    return await store.recommendations(day, publicationWindow(day, new Date(), LOCAL_ZONE()).cutoff, ids.map(Number));
  }
  if (path === "/api/following") return await followingList(database());
  const thread = path.match(/^\/api\/threads\/(\d+)$/);
  if (thread) {
    const id = identifier(thread[1]);
    const through = issueDate(url.searchParams.get("through"));
    const details = await threadDetails(database(), id, through);
    if (!details) throw new RequestError(404, "Story thread not found.");
    return details;
  }
  if (path === "/api/preferences") return await store.preferences();
  if (path === "/api/saved") {
    if (url.searchParams.get("stories") !== "1") return await store.saved();
    const [stories, articles] = await Promise.all([store.savedStories(), store.saved()]);
    return [...stories, ...articles];
  }
  if (path === "/api/refresh") {
    return await store.job("refresh") || { status: "idle" };
  }
  const match = path.match(/^\/api\/articles\/(\d+)(\/archive)?$/);
  if (match) {
    const article = await requiredArticle(identifier(match[1]));
    return match[2] ? await archive(article, false) : article;
  }
  throw new RequestError(404, "Page not found.");
}

async function postData(
  path: string,
  data: Record<string, unknown>,
): Promise<[unknown, number?]> {
  if (path === "/api/reader/saved") {
    if (typeof data.id !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(data.id) || typeof data.value !== "boolean") {
      throw new RequestError(400, "Choose an edition item and a bookmark setting.");
    }
    return [await store.saveIllustrated(data.id, data.value)];
  }
  if (path === "/api/refresh") {
    const result = await refresh();
    return [result, result.status === "running" ? 202 : 200];
  }
  const bookmark = path.match(/^\/api\/stories\/(\d+)\/save$/);
  if (bookmark) {
    if (typeof data.value !== "boolean") throw new RequestError(400, "Choose a bookmark setting.");
    return [await store.saveStory(identifier(bookmark[1]), data.value)];
  }
  const threadAction = path.match(/^\/api\/threads\/(\d+)\/(follow|seen)$/);
  if (threadAction) {
    if (
      typeof data.story_id !== "number" ||
      !Number.isSafeInteger(data.story_id) || data.story_id < 1 ||
      (threadAction[2] === "follow" && typeof data.following !== "boolean")
    ) throw new RequestError(400, "Choose a story and follow setting.");
    const action = threadAction[2] === "seen"
      ? "seen"
      : data.following
      ? "follow"
      : "unfollow";
    if (
      !await updateThread(
        database(),
        identifier(threadAction[1]),
        data.story_id,
        action,
      )
    ) throw new RequestError(404, "Story thread not found.");
    return [action === "seen" ? { ok: true } : { following: data.following }];
  }
  const progress = path.match(/^\/api\/articles\/(\d+)\/progress$/);
  if (progress) {
    const point = readProgress(data);
    if (!point) throw new RequestError(400, "Invalid reading position.");
    if (!await recordProgress(database(), identifier(progress[1]), point)) {
      throw new RequestError(404, "Article not found.");
    }
    return [{ ok: true }];
  }
  if (path === "/api/decisions") {
    const decision = readDecision(data.key, data.id, data.value);
    if (!decision) throw new RequestError(400, "Invalid edition decision.");
    if (decision.value && data.rating === undefined) throw new RequestError(400, "Choose a rating first.");
    if (data.rating !== undefined && (typeof data.rating !== "number" || ![-1, 0, 1].includes(data.rating))) {
      throw new RequestError(400, "Invalid story rating.");
    }
    await store.decide(decision, data.rating as number | undefined);
    return [{ ok: true }];
  }
  if (path === "/api/decisions/import") {
    const input = data.decisions;
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new RequestError(400, "Invalid edition decisions.");
    }
    const values = [];
    for (const [key, group] of Object.entries(input)) {
      if (!group || typeof group !== "object" || Array.isArray(group)) continue;
      for (const [id, value] of Object.entries(group)) {
        const decision = readDecision(key, id, value);
        if (decision) values.push(decision);
      }
    }
    if (values.length > 200) {
      throw new RequestError(400, "Send at most 200 decisions at a time.");
    }
    return [{ imported: await saveDecisions(database(), values, true) }];
  }
  const articleAction = path.match(
    /^\/api\/articles\/(\d+)\/(save|feedback|archive|reader)$/,
  );
  if (articleAction) {
    const id = identifier(articleAction[1]);
    if (articleAction[2] === "archive") {
      const result = await archive(await requiredArticle(id), true);
      return [result, result.status === "pending" ? 202 : 200];
    }
    if (articleAction[2] === "reader") {
      const result = await readArticle(await requiredArticle(id));
      return [result, result.status === "pending" ? 202 : 200];
    }
    if (articleAction[2] === "save" && typeof data.value === "boolean") {
      await store.save(id, data.value);
      return [{ saved: data.value }];
    }
    if (
      articleAction[2] === "feedback" &&
      (data.value === -1 || data.value === 0 || data.value === 1)
    ) {
      return [await store.rate(id, data.value, data.explicit === true)];
    }
    throw new RequestError(400, "Choose an article setting.");
  }
  if (path === "/api/preferences/deals" && typeof data.fewer === "boolean") {
    await store.fewerDeals(data.fewer);
    return [{ fewer: data.fewer }];
  }
  const feedAction = path.match(/^\/api\/feeds\/(\d+)$/);
  if (feedAction) {
    const changes: Record<string, boolean> = {};
    for (const key of ["enabled", "following"]) {
      if (typeof data[key] === "boolean") changes[key] = data[key] as boolean;
    }
    if (Object.keys(changes).length === 0) {
      throw new RequestError(400, "Choose a source setting.");
    }
    await store.configureFeed(identifier(feedAction[1]), changes);
    return [changes];
  }
  if (path === "/api/feeds") {
    const feedURL = typeof data.url === "string" && normalizeURL(data.url);
    const topic = data.topic;
    if (!feedURL || typeof topic !== "string" || !VALID_TOPICS.has(topic)) {
      throw new RequestError(
        400,
        "Enter a public RSS or Atom feed URL and choose its topic.",
      );
    }
    let fetched;
    try {
      fetched = await fetchFeed({ url: feedURL, topic, name: "" }, {
        conditional: false,
      });
    } catch {
      throw new RequestError(
        422,
        "Could not read this feed. Check the RSS or Atom URL.",
      );
    }
    await store.addFeed(
      feedURL,
      fetched.name,
      topic,
      fetched.records || [],
      fetched.etag,
      fetched.modified,
    );
    return [{ name: fetched.name }, 201];
  }
  if (path === "/api/topics") {
    if (
      typeof data.topic !== "string" || !VALID_TOPICS.has(data.topic) ||
      typeof data.follow !== "boolean"
    ) {
      throw new RequestError(400, "Choose a topic and follow setting.");
    }
    await store.followTopic(data.topic, data.follow);
    return [{ ok: true }];
  }
  if (path === "/api/paywalls") {
    const domain = typeof data.domain === "string"
      ? data.domain.toLowerCase().trim().replace(/^www\./, "")
      : "";
    if (
      domain.length > 253 ||
      !/^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z]{2,24}$/.test(domain)
    ) {
      throw new RequestError(400, "Enter a domain such as example.com.");
    }
    await store.paywall(domain, data.remove === true);
    return [{ ok: true }];
  }
  throw new RequestError(404, "Page not found.");
}

export function handle(request: Request): Promise<Response> {
  return withDatabase(() => handleRequest(request));
}

async function handleRequest(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const path = apiPath(url);
  let cookies: string[] = [];
  try {
    if (path === "/api/cron/refresh" && request.method === "GET") {
      const cronSecret = Deno.env.get("DAYMARK_CRON_SECRET");
      if (!authorizedCron(request.headers, cronSecret)) {
        return response({ error: "Unauthorized." }, 401);
      }
      const result = await refresh(true);
      const code = result.status === "error" || result.edition === "empty"
        ? 503
        : result.status === "running"
        ? 202
        : 200;
      return response(result, code);
    }
    const proxySecret = Deno.env.get("DAYMARK_PROXY_SECRET");
    if (!proxySecret) {
      return response({ error: "Openband is still being set up." }, 503);
    }
    if (
      !matchesSecret(request.headers.get("X-Daymark-Proxy-Key"), proxySecret)
    ) {
      return response({ error: "Unauthorized." }, 401);
    }
    if (!["GET", "POST"].includes(request.method)) {
      return response({ error: "Method not allowed." }, 405);
    }
    // No session lookup, cookie refresh or personalized queries on this path.
    if (request.method === "GET" && !url.search &&
        (path === "/api/public/edition" || path === "/api/public/watch")) {
      const part = path === "/api/public/edition" ? "news" : "watch";
      const data = await store.publicEdition(part);
      validatePublic(part, data);
      if (request.headers.get("x-openband-tags") !== "1") {
        return response(withoutTags(part, data));
      }
      const result = response(data);
      result.headers.set("X-Openband-Tags", "1");
      return result;
    }
    const auth = createAuth();
    const cookie = request.headers.get("Cookie") || "";
    if (request.method === "POST" && path === "/api/auth/sign-in") {
      const data = await payloadOf(request);
      const result = await auth.signIn(data.email, data.password);
      return response(
        { enabled: true, authenticated: result.authenticated },
        200,
        result.cookies,
      );
    }
    if (request.method === "POST" && path === "/api/auth/sign-out") {
      await payloadOf(request);
      const result = await auth.signOut(cookie);
      return response(
        { enabled: true, authenticated: false },
        200,
        result.cookies,
      );
    }
    const session = await auth.session(cookie);
    cookies = session.cookies;
    if (request.method === "GET" && path === "/api/auth/session") {
      return response(
        { enabled: true, authenticated: session.authenticated },
        200,
        cookies,
      );
    }
    if (!session.authenticated) {
      return response({ error: "Sign in to continue." }, 401, cookies);
    }
    if (request.method === "GET") {
      return response(await getData(path, url), 200, cookies);
    }
    const [result, status] = await postData(path, await payloadOf(request));
    return response(result, status, cookies);
  } catch (error) {
    if (
      error instanceof RequestError || error instanceof AuthError ||
      error instanceof StorageError || error instanceof WatchError
    ) {
      return response({ error: error.message }, error.status, cookies);
    }
    console.error(
      "Openband edge request failed",
      error instanceof Error ? error.name : "unknown",
    );
    return response(
      { error: "Could not complete the request. Check the function logs." },
      500,
      cookies,
    );
  }
}
