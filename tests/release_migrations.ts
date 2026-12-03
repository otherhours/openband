// Run in a fresh CI database. The optional outer transaction also lets the
// same checks run on a local PostgreSQL server with all changes rolled back.
import assert from "node:assert/strict";
import postgres from "npm:postgres@3.4.9";
import { migrate, readMigrations } from "../scripts/release/migrate.ts";

const directory = new URL("../supabase/migrations/", import.meta.url);
type Query = postgres.Sql | postgres.TransactionSql;

async function verify(db: Query) {
  const inTransaction = "savepoint" in db;
  const transaction = inTransaction ? db.savepoint : db.begin;
  const [target] = await db`SELECT to_regnamespace('daymark') IS NULL AS empty`;
  assert.ok(
    target.empty,
    "Use a test database without an existing daymark schema.",
  );
  const files = await readMigrations();
  const install = (adopt = false) => migrate(transaction, files, adopt);

  await assert.rejects(() => install(true), /Incomplete Openband baseline/);
  // pg_cron, Vault and the scheduled refresh are managed by Supabase.
  for (
    const name of [
      "20261129001000_daymark.sql",
      "20261129145306_expand_daymark_feed_defaults.sql",
      "20261130094436_reader_preference.sql",
    ]
  ) {
    await db.unsafe(await Deno.readTextFile(new URL(name, directory)));
  }
  await assert.rejects(() => install(), /--adopt-baseline/);
  await db`GRANT USAGE ON SCHEMA daymark TO PUBLIC`;
  await assert.rejects(() => install(true), /Incomplete Openband baseline/);
  await db`REVOKE USAGE ON SCHEMA daymark FROM PUBLIC`;
  await db`ALTER TABLE daymark.article ADD COLUMN author text`;
  await assert.rejects(() => install(true), /Untracked post-baseline/);
  const [ledger] =
    await db`SELECT to_regclass('daymark.release_migration') IS NULL AS absent`;
  assert.ok(ledger.absent);
  await db`ALTER TABLE daymark.article DROP COLUMN author`;

  const expected = files.map((file) => file.name);
  assert.deepEqual(expected.slice(0, 2), [
    "20261203010000_editorial.sql",
    "20261203020000_continuity.sql",
  ]);
  if (inTransaction) {
    assert.deepEqual(await install(true), expected);
  } else {
    // Separate connections take the same transaction lock and apply each file once.
    const results = await Promise.all([install(true), install(true)]);
    assert.deepEqual(results.flat().sort(), expected);
  }
  assert.deepEqual(await install(), []);
  const [current] = await db`
    SELECT to_regclass('daymark.edition_feature') IS NOT NULL AND to_regclass('daymark.thread_story') IS NOT NULL AS upgraded,
      NOT has_table_privilege('daymark_app', 'daymark.release_migration', 'INSERT') AS private`;
  assert.ok(current.upgraded && current.private);

  await assert.rejects(
    () =>
      migrate(transaction, [
        { ...files[0], checksum: "changed" },
        ...files.slice(1),
      ], false),
    /history differs/,
  );
  await assert.rejects(
    () => migrate(transaction, files.slice(1), false),
    /history differs/,
  );
  const next = {
    version: "99999999999999",
    name: "99999999999999_test.sql",
    checksum: "test",
  };
  for (const statement of ["SELECT 1 / 0", "COMMIT"]) {
    const sql = `CREATE TABLE daymark.release_test(value int); ${statement};`;
    await assert.rejects(
      () => migrate(transaction, [...files, { ...next, sql }], false),
      /division by zero|transaction|SPI/i,
    );
    const [after] = await db`
      SELECT to_regclass('daymark.release_test') IS NULL AS rolled_back,
        (SELECT count(*)::int FROM daymark.release_migration) AS records`;
    assert.ok(after.rolled_back);
    assert.equal(after.records, files.length);
  }
  assert.deepEqual(
    await migrate(transaction, [...files, {
      ...next,
      sql: "CREATE TABLE daymark.release_test(value int)",
    }], false),
    [next.name],
  );
}

const url = Deno.env.get("OPENBAND_MIGRATION_TEST_DATABASE_URL");
if (!url) {
  throw Error(
    "Set OPENBAND_MIGRATION_TEST_DATABASE_URL to a disposable test database.",
  );
}
const db = postgres(url, { max: 3, prepare: false, connect_timeout: 10 });
try {
  if (Deno.args.includes("--rollback")) {
    const rollback = Error("Discard the local test fixture.");
    await assert.rejects(
      db.begin(async (tx) => {
        await verify(tx);
        throw rollback;
      }),
      (e) => e === rollback,
    );
  } else {
    await verify(db);
  }
  console.log("Openband release migrations passed.");
} finally {
  await db.end();
}
