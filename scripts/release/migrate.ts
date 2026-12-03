import postgres from "npm:postgres@3.4.9";

// Production adopted these changes under different timestamps in a shared
// Supabase project. Keep their source immutable and never replay them here.
const baseline = new Map([
  [
    "20261129001000_daymark.sql",
    "680d0d785ed01b745c1cf80913d26e6b8e3fb8672d7c1f11b943c5e39ce017c5",
  ],
  [
    "20261129002000_daymark_morning_refresh.sql",
    "cbc940a91bb0ad5e511d550d633f89f27161c341a1f795baa0df1f7d1fa95981",
  ],
  [
    "20261129145306_expand_daymark_feed_defaults.sql",
    "54fd30414c59eacfd4d77a02316eb636a4164ebba3bbc472df9e584970a2640c",
  ],
  [
    "20261130094436_reader_preference.sql",
    "d4c24ef4f7dbb30acc846c93a892baacab65f8b9a2867318ff91fc5a3043ed02",
  ],
]);
const baselineVersion = "20261130094436";
const directory = new URL("../../supabase/migrations/", import.meta.url);
type Migration = {
  name: string;
  version: string;
  checksum: string;
  sql: string;
};

export async function readMigrations(): Promise<Migration[]> {
  const seen = new Set<string>();
  const migrations: Migration[] = [];
  for await (const entry of Deno.readDir(directory)) {
    if (!entry.name.endsWith(".sql")) continue;
    const match = /^(\d{14})_[a-z0-9_]+\.sql$/.exec(entry.name);
    if (!entry.isFile || !match || seen.has(match[1])) {
      throw Error(`Invalid or duplicate migration: ${entry.name}`);
    }
    const version = match[1];
    seen.add(version);
    const bytes = await Deno.readFile(new URL(entry.name, directory));
    const checksum = new Uint8Array(
      await crypto.subtle.digest("SHA-256", bytes),
    ).toHex();
    if (version <= baselineVersion) {
      if (checksum !== baseline.get(entry.name)) {
        throw Error(`Unexpected baseline migration: ${entry.name}`);
      }
    } else {
      migrations.push({
        name: entry.name,
        version,
        checksum,
        sql: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      });
    }
  }
  for (const name of baseline.keys()) {
    if (!seen.has(name.slice(0, 14))) {
      throw Error(`Missing baseline migration: ${name}`);
    }
  }
  return migrations.sort((a, b) => a.version.localeCompare(b.version));
}

async function adoptBaseline(tx: postgres.TransactionSql) {
  const missing = await tx`
    SELECT name FROM unnest(ARRAY['config','feed','topic_follow','paywall','article','article_feed',
      'edition','story','story_article','recommendation','bookmark','feedback','snapshot','job','reader_preference']) AS name
    WHERE NOT EXISTS (SELECT 1 FROM pg_class c
      WHERE c.oid = to_regclass('daymark.' || name) AND c.relkind = 'r' AND c.relrowsecurity)`;
  if (missing.length) {
    throw Error(
      `Incomplete Openband baseline: ${missing.map((r) => r.name).join(", ")}`,
    );
  }
  const [state] = await tx`
    SELECT has_schema_privilege(to_regrole('daymark_app'), 'daymark', 'USAGE')
      AND has_column_privilege(to_regrole('daymark_app'), 'daymark.reader_preference', 'fewer_deals', 'UPDATE')
      AND NOT EXISTS (SELECT FROM pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
        WHERE n.nspname = 'daymark' AND a.grantee = 0)
      AND EXISTS (SELECT FROM pg_policies WHERE schemaname = 'daymark' AND tablename = 'reader_preference'
        AND 'daymark_app' = ANY(roles))
      AND EXISTS (SELECT FROM daymark.config WHERE key = 'initialized' AND value = '1')
      AND EXISTS (SELECT FROM daymark.reader_preference WHERE singleton AND fewer_deals IS NOT NULL)
      AS initialized,
    EXISTS (SELECT FROM unnest(ARRAY['edition_feature','thread_story','thread_follow','reading_position','edition_decision']) AS name
      WHERE to_regclass('daymark.' || name) IS NOT NULL)
      OR EXISTS (SELECT FROM pg_attribute WHERE NOT attisdropped
        AND ((attrelid = 'daymark.article'::regclass AND attname = 'author')
          OR (attrelid = 'daymark.story_article'::regclass AND attname IN ('question','role','contribution','is_background'))))
      AS untracked`;
  if (!state.initialized) {
    throw Error(
      "Incomplete Openband baseline: check initialization, private schema and application permissions.",
    );
  }
  if (state.untracked) {
    throw Error(
      "Untracked post-baseline objects exist. Reconcile the partial installation before deploying.",
    );
  }
  await tx`CREATE TABLE daymark.release_migration (
    version text PRIMARY KEY, name text NOT NULL, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
  )`;
  await tx`ALTER TABLE daymark.release_migration ENABLE ROW LEVEL SECURITY`;
  await tx`REVOKE ALL ON daymark.release_migration FROM PUBLIC, daymark_app`;
}

type Transaction = (
  step: (tx: postgres.TransactionSql) => Promise<string | null>,
) => Promise<string | null>;

export async function migrate(
  transaction: Transaction,
  migrations: Migration[],
  adopt: boolean,
) {
  const applied: string[] = [];
  for (;;) {
    const name = await transaction(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended('openband.daymark.release_migration', 0))`;
      const [ledger] =
        await tx`SELECT to_regclass('daymark.release_migration') IS NOT NULL AS present`;
      if (!ledger.present) {
        if (!adopt) {
          throw Error(
            "First deployment requires --adopt-baseline on the existing Openband database.",
          );
        }
        await adoptBaseline(tx);
      }
      const history =
        await tx`SELECT version, name, checksum FROM daymark.release_migration ORDER BY version`;
      for (const [i, row] of history.entries()) {
        const file = migrations[i];
        if (
          !file || row.version !== file.version || row.name !== file.name ||
          row.checksum !== file.checksum
        ) {
          throw Error(
            `Migration history differs from this release at ${row.name}.`,
          );
        }
      }
      const file = migrations[history.length];
      if (!file) return null;
      // SPI executes the entire file inside this transaction, including nested
      // DO blocks. PostgreSQL rejects transaction control inside the function.
      const [block] =
        await tx`SELECT format('DO %L', format('BEGIN EXECUTE %L; END', ${file.sql}::text)) AS command`;
      await tx.unsafe(block.command);
      await tx`INSERT INTO daymark.release_migration (version, name, checksum) VALUES (${file.version}, ${file.name}, ${file.checksum})`;
      return file.name;
    });
    if (name === null) return applied;
    applied.push(name);
    console.log(`Applied ${name}`);
  }
}

if (import.meta.main) {
  if (Deno.args.some((arg) => arg !== "--adopt-baseline")) {
    throw Error("Usage: migrate.ts [--adopt-baseline]");
  }
  const url = Deno.env.get("OPENBAND_MIGRATION_DATABASE_URL");
  if (!url) {
    throw Error(
      "Set OPENBAND_MIGRATION_DATABASE_URL to the Openband schema owner connection.",
    );
  }
  const db = postgres(url, { max: 1, prepare: false, connect_timeout: 15 });
  try {
    const applied = await migrate(
      db.begin,
      await readMigrations(),
      Deno.args.includes("--adopt-baseline"),
    );
    if (!applied.length) {
      console.log("Openband database migrations are current.");
    }
  } finally {
    await db.end();
  }
}
