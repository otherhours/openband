import assert from "node:assert/strict";
import { parseArgs, planSplit } from "../scripts/editorial-maintenance.ts";

function member(id: string, article_id: string | null, lead_id = article_id) {
  return { id, day: "2026-12-01", title: `Story ${id}`, article_id, lead_id };
}
const members = [
  member("51", "101"),
  member("53", "102"),
  member("55", null, "103"),
  member("58", "104"),
];

Deno.test("thread split moves only the suffix and rewinds a follow to the latest retained development", () => {
  const result = planSplit(members, "51", "55", "58");
  assert.deepEqual(result.moved.map((story) => story.id), ["55", "58"]);
  assert.equal(result.rewind?.id, "53");
  assert.equal(result.citation, "103");
  assert.equal(planSplit(members, "51", "55", "51").rewind, null);
  assert.equal(planSplit(members, "51", "55", null).rewind, null);
});
Deno.test("stale and invalid splits fail before any write", () => {
  assert.throws(() => planSplit(members, "55", "55", null));
  assert.throws(() => planSplit(members, "51", "51", null));
  assert.throws(() => planSplit(members, "51", "52", null));
  assert.throws(() =>
    planSplit([members[0], member("61", null)], "51", "61", null)
  );
});
Deno.test("maintenance actions are explicit, previewed by default and use valid dates and postgres IDs", () => {
  assert.equal(parseArgs(["prefer-feature", "2026-12-03", "100"]).apply, false);
  assert.equal(parseArgs(["split-thread", "40", "100", "--apply"]).apply, true);
  for (
    const args of [
      ["split-thread", "3", "3"],
      ["prefer-feature", "2026-02-30", "1"],
      ["prefer-feature", "2026-12-03", "9223372036854775808"],
      ["split-thread", "1", "2", "yes"],
    ]
  ) assert.throws(() => parseArgs(args));
});
