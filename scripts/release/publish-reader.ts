import { validatePublic } from "../../supabase/functions/daymark/public-edition.js";
import postgres from "npm:postgres@3.4.9";
import { checkMigrationTarget } from "../ci/verify-release-target.mjs";

type Json = null | string | number | boolean | Json[] | JsonObject;
type JsonObject = { [key: string]: Json };
type Video = JsonObject & {
  id: string;
  channel_id: string;
  published: string;
  thumbnail: string;
};

function object(value: Json): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function rows(data: JsonObject, key: string): JsonObject[] {
  const value = data[key];
  if (!Array.isArray(value) || !value.length || !value.every(object)) {
    throw Error(`Cannot publish an edition without valid ${key}.`);
  }
  return value;
}

export function readerPayload(news: Json, watch: Json) {
  if (!object(news) || !object(watch)) {
    throw Error("Expected two reader JSON objects.");
  }
  const generated = object(news.meta) && news.meta.generated;
  if (
    typeof generated !== "string" || !Number.isFinite(Date.parse(generated))
  ) {
    throw Error("Reader edition has no valid generation time.");
  }
  for (const key of ["stories", "reads", "sources"]) rows(news, key);
  const channels = new Set(
    rows(watch, "channels").map((channel) => channel.id),
  );
  const videos = rows(watch, "videos").map((video) => {
    const { id, channel_id, published } = video;
    if (
      typeof id !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(id) ||
      typeof channel_id !== "string" || !channels.has(channel_id) ||
      typeof published !== "string" || !Number.isFinite(Date.parse(published))
    ) {
      throw Error("Reader edition contains an invalid video.");
    }
    // The standalone exporter keeps thumbnails beside its HTML. The live API
    // serves only JSON and uses YouTube's canonical thumbnail for each upload.
    return {
      ...video,
      id,
      channel_id,
      published,
      thumbnail: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    };
  });
  const stale = watch.stale_channels;
  if (
    !Array.isArray(stale) ||
    !stale.every((id) => typeof id === "string" && channels.has(id))
  ) {
    throw Error("Reader edition contains an invalid list of stale channels.");
  }
  validatePublic("news", news);
  validatePublic("watch", { ...watch, videos });
  return {
    generated,
    news,
    watch: { ...watch, videos, stale_channels: stale },
  };
}

export async function publishReader(
  db: postgres.Sql,
  edition: ReturnType<typeof readerPayload>,
) {
  return await db.begin(async (tx) => {
    // A release and a scheduled refresh can overlap even on the first insert.
    await tx`SELECT pg_advisory_xact_lock(hashtextextended('daymark.illustrated_edition', 0))`;
    const [prior] =
      await tx`SELECT generated >= ${edition.generated}::timestamptz AS current,
      CASE WHEN ${
        edition.watch.stale_channels.length > 0
      } THEN watch->'videos' END AS videos
      FROM daymark.public_edition WHERE singleton`;
    if (prior?.current) return false;

    let watch = edition.watch;
    if (prior?.videos) {
      const videos = new Map<string, Video>();
      // A failed channel can come back with the checkout's older seed list.
      // Retain its previously published uploads until the live feed recovers.
      for (const video of prior.videos as Video[]) {
        if (watch.stale_channels.includes(video.channel_id)) {
          videos.set(video.id, video);
        }
      }
      for (const video of watch.videos) {
        // A bundled seed can repeat an existing upload without its labels.
        // Prefer the last validated copy on an outage for that channel.
        if (videos.get(video.id)?.channel_id !== video.channel_id) videos.set(video.id, video);
      }
      watch = {
        ...watch,
        videos: [...videos.values()].sort((a, b) =>
          b.published.localeCompare(a.published) || b.id.localeCompare(a.id)
        ),
      };
    }
    // Validate again after the stale-channel merge. Only public snapshots
    // can feed this fallback, never the legacy illustrated edition.
    validatePublic("news", edition.news);
    validatePublic("watch", watch);
    await tx`INSERT INTO daymark.public_edition (generated, news, watch)
      VALUES (${edition.generated}::timestamptz, ${tx.json(edition.news)}, ${
      tx.json(watch)
    })
      ON CONFLICT (singleton) DO UPDATE SET generated = EXCLUDED.generated,
        news = EXCLUDED.news, watch = EXCLUDED.watch`;
    // Keep the existing owner reader and its bookmark lookup current.
    await tx`INSERT INTO daymark.illustrated_edition (generated, news, watch)
      SELECT generated, news, watch FROM daymark.public_edition WHERE singleton
      ON CONFLICT (singleton) DO UPDATE SET generated = EXCLUDED.generated,
        news = EXCLUDED.news, watch = EXCLUDED.watch
      WHERE daymark.illustrated_edition.generated < EXCLUDED.generated`;
    return true;
  });
}

// Scheduled publishes do not install an Edge Function. A schedule might
// run before a successful rollout, when the old validator rejects any tags.
export async function verifyTagSupport(request: typeof fetch = fetch) {
  const result = await request("https://openband.pages.dev/api/public/watch", {
    headers: { "X-Openband-Tags": "1" },
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  await result.body?.cancel();
  if (!result.ok || result.headers.get("x-openband-tags") !== "1") {
    throw Error("Deploy the compatible public reader before publishing tagged feeds.");
  }
}

if (import.meta.main) {
  if (Deno.args.length !== 2) {
    throw Error("Usage: publish-reader.ts <news.json> <watch.json>");
  }
  const [news, watch] = await Promise.all(
    Deno.args.map(async (path) => JSON.parse(await Deno.readTextFile(path))),
  );
  const edition = readerPayload(news, watch);
  const url = Deno.env.get("OPENBAND_MIGRATION_DATABASE_URL");
  if (!url) throw Error("Missing OPENBAND_MIGRATION_DATABASE_URL.");
  const ref = Deno.env.get("SUPABASE_PROJECT_REF");
  if (!ref) throw Error("Missing SUPABASE_PROJECT_REF.");
  checkMigrationTarget(url, ref);
  if (Deno.env.get("CI_PIPELINE_SOURCE") === "schedule") await verifyTagSupport();
  const db = postgres(url, { max: 1, prepare: false, connect_timeout: 15 });
  try {
    const published = await publishReader(db, edition);
    console.log(
      published
        ? `Published illustrated edition ${edition.generated}.`
        : "An equal or newer illustrated edition is already published.",
    );
  } finally {
    await db.end();
  }
}
