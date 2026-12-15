import { createHmac } from "node:crypto";
import { onRequest } from "../functions/api/[[path]].js";
import { handle } from "../supabase/functions/daymark/handler.ts";
import { store } from "../supabase/functions/daymark/storage.ts";
import type { Article } from "../supabase/functions/daymark/storage.ts";

const pages = "https://daymark.pages.dev";
const service = "https://daymarktest.supabase.co";
const env = {
  SUPABASE_URL: service,
  DAYMARK_PROXY_SECRET: "test-proxy-secret",
};
const authUser = {
  email: "reader@example.com",
  email_confirmed_at: "2026-11-28T12:00:00Z",
};

const readerArticle: Article = {
  id: 42,
  url: "https://publisher.example/river-walk",
  publisher: "Example News",
  domain: "publisher.example",
  title: "A river walk opens",
  excerpt: "A short feed excerpt.",
  image: "",
  topic: "World",
  published: "2026-11-28T15:00:00+00:00",
  full_text: false,
  saved: false,
  rating: 0,
  rated: false,
  paywalled: false,
  resolved: 1,
  snapshot: null,
  archive_provider: null,
};

function assert(value: unknown, message = "Assertion failed"): asserts value {
  if (!value) throw new Error(message);
}

function provideServices(run: () => Promise<void>) {
  const initialFetch = globalThis.fetch;
  const settings = {
    ...env,
    DAYMARK_CRON_SECRET: "test-cron-secret",
    DAYMARK_OWNER_EMAIL: authUser.email,
    DAYMARK_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_testing123",
  };
  const oldSettings = Object.fromEntries(
    Object.keys(settings).map((key) => [key, Deno.env.get(key)]),
  );
  for (const [key, value] of Object.entries(settings)) Deno.env.set(key, value);
  globalThis.fetch = (input, options) => {
    const request = new Request(input, options);
    const path = new URL(request.url).pathname;
    if (path.startsWith("/functions/v1/daymark/")) return handle(request);
    if (path === "/auth/v1/token") {
      return Promise.resolve(Response.json({
        user: authUser,
        access_token: "sample.edge.access",
        refresh_token: "sample-edge-refresh",
        expires_in: 3600,
      }));
    }
    if (path === "/auth/v1/user") {
      assert(
        request.headers.get("Authorization") === "Bearer sample.edge.access",
      );
      return Promise.resolve(Response.json(authUser));
    }
    throw new Error("Unexpected mocked network request");
  };
  return run().finally(() => {
    globalThis.fetch = initialFetch;
    for (const [key, value] of Object.entries(oldSettings)) {
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
  });
}

Deno.test("Pages sign-in sets private cookies and gates the edition API", () =>
  provideServices(async () => {
    const initialEdition = store.edition;
    let seenDay: string | undefined;
    store.edition = (day, today) => {
      seenDay = day;
      return Promise.resolve({ edition: null, dates: [today], today });
    };
    try {
      const signedOut = await onRequest({
        request: new Request(`${pages}/api/edition`),
        env,
      });
      assert(signedOut.status === 401);
      const signIn = await onRequest({
        request: new Request(`${pages}/api/auth/sign-in`, {
          method: "POST",
          headers: { origin: pages, "Content-Type": "application/json" },
          body: JSON.stringify({
            email: authUser.email,
            password: "test-only",
          }),
        }),
        env,
      });
      assert(signIn.status === 200);
      const cookies = signIn.headers.getSetCookie();
      assert(
        cookies.length === 2 &&
          cookies.every((value) => value.includes("HttpOnly")),
      );
      const edition = await onRequest({
        request: new Request(`${pages}/api/edition?date=2026-11-27`, {
          headers: {
            cookie: cookies.map((cookie) => cookie.split(";")[0]).join("; "),
          },
        }),
        env,
      });
      assert(edition.status === 200 && seenDay === "2026-11-27");
    } finally {
      store.edition = initialEdition;
    }
  }));

Deno.test("Supabase requests need the proxy credential; cron needs its own secret", () =>
  provideServices(async () => {
    const direct = await handle(new Request(`${service}/daymark/api/edition`));
    assert(direct.status === 401);
    const viaPage = await onRequest({
      request: new Request(`${pages}/api/cron/refresh`, {
        headers: { Authorization: "Bearer test-cron-secret" },
      }),
      env,
    });
    assert(viaPage.status === 401);
  }));

Deno.test("illustrated edition and uploads require the owner session", () =>
  provideServices(async () => {
    const read = store.illustratedEdition;
    store.illustratedEdition = part => Promise.resolve({ part });
    try {
      for (const [path, part] of [["edition", "news"], ["watch", "watch"]]) {
        const url = `${pages}/api/reader/${path}`;
        const guest = await onRequest({ request: new Request(url), env });
        assert(guest.status === 401);
        const owner = await onRequest({
          request: new Request(url, { headers: { cookie: "__Host-daymark-access=sample.edge.access" } }), env,
        });
        assert(owner.status === 200 && (await owner.json()).part === part);
      }
    } finally {
      store.illustratedEdition = read;
    }
  }));

Deno.test("illustrated bookmarks require the owner and an existing edition ID", () =>
  provideServices(async () => {
    const id = "s000000000001";
    const url = pages + "/api/reader/saved";
    const cookie = "__Host-daymark-access=sample.edge.access";
    const request = (signedIn: boolean, value: unknown, key = id) => new Request(url, {
      method: "POST", headers: { origin: pages, "content-type": "application/json", ...(signedIn ? { cookie } : {}) },
      body: JSON.stringify({ id: key, value }),
    });
    assert((await onRequest({ request: new Request(url), env })).status === 401);
    assert((await onRequest({ request: new Request(url + "/" + id), env })).status === 401);
    assert((await onRequest({ request: request(false, true), env })).status === 401);
    assert((await onRequest({ request: request(true, "true"), env })).status === 400);
    assert((await onRequest({ request: request(true, true, "bad/id"), env })).status === 400);
    const originalSave = store.saveIllustrated;
    store.saveIllustrated = (key, value) => {
      assert(key === id);
      return Promise.resolve({ saved: value });
    };
    try {
      const response = await onRequest({ request: request(true, true), env });
      assert(response.status === 200 && (await response.json()).saved === true);
    } finally {
      store.saveIllustrated = originalSave;
    }
  }));

Deno.test("The edition scheduler accepts only a fresh signed refresh request", () =>
  provideServices(async () => {
    const initialEdition = store.edition;
    store.edition = (day, today) =>
      Promise.resolve({
        edition: {
          day: day ?? today,
          created: new Date().toISOString(),
          stories: [],
          recommendations: [],
          feature: null,
          decisions: {},
          ratings: {},
        },
        dates: [day ?? today],
        today,
      });
    const request = (at: number, key: string) => {
      const time = String(at);
      const signature = createHmac("sha256", key)
        .update(`daymark:refresh:${time}`)
        .digest("hex");
      return new Request(`${service}/daymark/api/cron/refresh`, {
        headers: {
          "X-Daymark-Cron-Time": time,
          "X-Daymark-Cron-Signature": signature,
        },
      });
    };
    try {
      const now = Math.floor(Date.now() / 1000);
      const valid = await handle(request(now, "test-cron-secret"));
      assert(
        valid.status === 200 && (await valid.json()).edition === "existing",
      );
      assert(
        (await handle(request(now - 121, "test-cron-secret"))).status === 401,
      );
      assert((await handle(request(now, "incorrect-secret"))).status === 401);
    } finally {
      store.edition = initialEdition;
    }
  }));

Deno.test("Pages rejects cross-origin writes before the request reaches Supabase", () =>
  provideServices(async () => {
    const result = await onRequest({
      request: new Request(`${pages}/api/auth/sign-in`, {
        method: "POST",
        headers: {
          origin: "https://unrelated.example",
          "Content-Type": "application/json",
        },
        body: "{}",
      }),
      env,
    });
    assert(result.status === 403);
  }));

Deno.test("The private reader returns embedded feed text to the signed-in owner", () =>
  provideServices(async () => {
    const initialArticle = store.article;
    let reads = 0;
    store.article = () => {
      reads++;
      return Promise.resolve({
        ...readerArticle,
        full_text: true,
        preview: false,
        shopping_deal: false,
        body: "<p>The full publisher feed text.</p>",
      });
    };
    const request = (cookie?: string) =>
      new Request(`${pages}/api/articles/42/reader`, {
        method: "POST",
        headers: {
          origin: pages,
          "Content-Type": "application/json",
          ...(cookie ? { cookie } : {}),
        },
        body: "{}",
      });
    try {
      const anonymous = await onRequest({ request: request(), env });
      assert(anonymous.status === 401 && reads === 0);
      const result = await onRequest({
        request: request("__Host-daymark-access=sample.edge.access"),
        env,
      });
      assert(result.status === 200);
      const body = await result.json();
      assert(body.status === "ready" && body.source === "feed");
      assert(body.html === "<p>The full publisher feed text.</p>");
    } finally {
      store.article = initialArticle;
    }
  }));

Deno.test("Opening a listed publisher uses the cached archive outcome and leaves the excerpt usable", () =>
  provideServices(async () => {
    const initialArticle = store.article;
    const initialClaim = store.claimJob;
    const initialJob = store.job;
    store.article = () =>
      Promise.resolve({
        ...readerArticle,
        preview: false,
        shopping_deal: false,
        paywalled: true,
        body: "",
      });
    store.claimJob = (key) => {
      assert(key === "archive:42");
      return Promise.resolve(null);
    };
    const open = () =>
      onRequest({
        request: new Request(`${pages}/api/articles/42/reader`, {
          method: "POST",
          headers: {
            origin: pages,
            "Content-Type": "application/json",
            cookie: "__Host-daymark-access=sample.edge.access",
          },
          body: "{}",
        }),
        env,
      });
    try {
      store.job = () => Promise.resolve({ status: "pending" });
      const pending = await open();
      assert(
        pending.status === 202 && (await pending.json()).status === "pending",
      );
      store.job = () => Promise.resolve({ status: "miss" });
      const missing = await open();
      const body = await missing.json();
      assert(missing.status === 200 && body.status === "excerpt");
      assert(body.reason === "archive_miss");
    } finally {
      store.article = initialArticle;
      store.claimJob = initialClaim;
      store.job = initialJob;
    }
  }));

Deno.test("following, historical dates and private reading-state writes use the owner session", () =>
  provideServices(async () => {
    const cookie = "__Host-daymark-access=sample.edge.access";
    const get = (path: string, authenticated = false) =>
      onRequest({
        request: new Request(pages + path, {
          headers: authenticated ? { cookie } : {},
        }),
        env,
      });
    assert((await get("/api/recommendations?date=2026-02-01")).status === 401);
    assert((await get("/api/recommendations?date=2026-02-01&exclude=1,-5",true)).status === 400);
    const originalPicks = store.recommendations;
    try {
      store.recommendations = (day,cutoff,excluded) => {
        assert(day === "2026-02-01" && cutoff > 0 && excluded.join(",") === "2,3");
        return Promise.resolve({ recommendations: [] });
      };
      const picks = await get("/api/recommendations?date=2026-02-01&exclude=2,3",true);
      assert(picks.status === 200 && (await picks.json()).recommendations.length === 0);
    } finally {
      store.recommendations = originalPicks;
    }
    assert((await get("/api/following")).status === 401);
    assert((await get("/api/threads/1")).status === 401);
    assert(
      (await get("/api/threads/1?through=2026-02-31", true)).status === 400,
    );
    for (
      const [path, payload] of [
        ["/api/articles/22/progress", {
          position: 5,
          updated_at: new Date().toISOString(),
        }],
        ["/api/decisions", {
          key: "2026-02-31/edition",
          id: 22,
          value: "Read",
        }],
        ["/api/decisions", { key:"2026-02-01/edition", id:22, value:"Read" }],
        ["/api/decisions", { key:"2026-02-01/edition", id:22, value:"Read", rating:2 }],
        ["/api/threads/22/follow", { story_id: 22, following: "yes" }],
      ] as const
    ) {
      const request = (authenticated: boolean) =>
        new Request(pages + path, {
          method: "POST",
          headers: {
            origin: pages,
            "content-type": "application/json",
            ...(authenticated ? { cookie } : {}),
          },
          body: JSON.stringify(payload),
        });
      assert(
        (await onRequest({ request: request(false), env })).status === 401,
      );
      assert((await onRequest({ request: request(true), env })).status === 400);
    }
  }));

Deno.test("anonymous reader serves only shared, validated GETs without a session", () =>
  provideServices(async () => {
    const { edition, watch } = await import("./public_fixture.js");
    const tagged = {
      news: { ...edition, reads: edition.reads.map(a => ({ ...a, tags: ["Space"] })),
        stories: edition.stories.map(s => ({ ...s, articles: s.articles.map(a => ({ ...a, tags: ["NASA"] })) })) },
      watch: { ...watch, videos: watch.videos.map(v => ({ ...v, tags: ["Prime Energy"] })) },
    };
    const original = store.publicEdition;
    const reads: string[] = [];
    store.publicEdition = part => {
      reads.push(part);
      return Promise.resolve(tagged[part]);
    };
    try {
      const headers = { cookie: "__Host-daymark-access=sample.edge.access" };
      for (const path of ["edition", "watch"]) {
        const url = pages + "/api/public/" + path;
        for (const request of [new Request(url), new Request(url, { headers })]) {
          const result = await onRequest({ request, env });
          assert(result.status === 200 && !result.headers.has("set-cookie"));
          assert(result.headers.get("cache-control")?.startsWith("public"));
          assert(JSON.stringify(await result.json()) === JSON.stringify(path === "edition" ? edition : watch));
        }
        const request = new Request(url, { headers: { ...headers, "X-Openband-Tags": "1" } });
        const result = await onRequest({ request, env });
        assert(result.headers.get("x-openband-tags") === "1");
        assert(result.headers.get("cache-control")?.startsWith("private"));
        assert(result.headers.get("vary")?.toLowerCase().includes("x-openband-tags"));
        assert(!result.headers.has("set-cookie"));
        assert(JSON.stringify(await result.json()) === JSON.stringify(path === "edition" ? tagged.news : tagged.watch));
        const post = new Request(url, { method: "POST", headers: { origin: pages, "content-type": "application/json" }, body: "{}" });
        assert((await onRequest({ request: post, env })).status === 401);
      }
      for (const path of ["public/edition?owner=1", "public/edition/other", "public/saved", "reader/edition",
        "reader/saved", "reader/watch", "reader/channels", "reader/uploads", "preferences", "paywalls",
        "article/1", "bookmarks", "archive", "refresh", "feedback"]) {
        const result = await onRequest({ request: new Request(pages + "/api/" + path), env });
        assert(result.status === 401 && result.headers.get("cache-control") === "no-store", path);
      }
      assert(reads.join(",") === "news,news,news,watch,watch,watch");
      const direct = await handle(new Request(service + "/daymark/api/public/edition"));
      assert(direct.status === 401);
    } finally {
      store.publicEdition = original;
    }
  }));
