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

// PostgreSQL JSONB cannot represent NUL or unpaired UTF-16 surrogates.
// Inspect decoded strings, preserving literal backslash escapes and valid pairs.
function validText(value: string) {
  return !value.includes("\0") && value.isWellFormed();
}

const proseFields = new Set(["title", "summary", "excerpt", "paragraphs"]);

function checkedText(
  value: Json,
  counts: Map<string, number>,
  field = "",
): Json {
  if (typeof value === "string") {
    if (validText(value)) return value;
    if (!proseFields.has(field)) {
      throw Error("Invalid Unicode outside reader prose.");
    }
    counts.set(field, (counts.get(field) ?? 0) + 1);
    return value.toWellFormed().replaceAll("\0", "\uFFFD");
  }
  if (Array.isArray(value)) {
    const itemField = field === "paragraphs" ? field : "";
    return value.map((entry) => checkedText(entry, counts, itemField));
  }
  if (!object(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => {
      if (!validText(key)) {
        throw Error("Invalid Unicode in reader key.");
      }
      return [key, checkedText(child, counts, key)];
    }),
  );
}

export function readerPayload(
  news: Json,
  watch: Json,
  report: (message: string) => void = console.warn,
) {
  const counts = new Map<string, number>();
  news = checkedText(news, counts);
  watch = checkedText(watch, counts);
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
  if (counts.size) {
    report(
      `Repaired reader prose fields: ${
        JSON.stringify(Object.fromEntries(counts))
      }`,
    );
  }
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
      FROM daymark.illustrated_edition WHERE singleton`;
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
        // A checkout seed may be older than the last successful feed.
        if (
          watch.stale_channels.includes(video.channel_id) &&
          videos.has(video.id)
        ) continue;
        videos.set(video.id, video);
      }
      watch = {
        ...watch,
        videos: [...videos.values()].sort((a, b) =>
          b.published.localeCompare(a.published) || b.id.localeCompare(a.id)
        ),
      };
    }
    await tx`INSERT INTO daymark.illustrated_edition (generated, news, watch)
      VALUES (${edition.generated}::timestamptz, ${tx.json(edition.news)}, ${
      tx.json(watch)
    })
      ON CONFLICT (singleton) DO UPDATE SET generated = EXCLUDED.generated,
        news = EXCLUDED.news, watch = EXCLUDED.watch`;
    return true;
  });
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
