import assert from "node:assert/strict";
import { rankPicks } from "./recommendations.js";

const date = "2026-10-11T08:00:00Z";
const now = Date.parse(date);
function article(id: number, title: string, domain: string, topic: string, published = date) {
  return { id, title, domain, publisher: domain, topic, published };
}
const rover = article(10, "Rover maps an ancient lake", "space", "Science");
const bank = article(11, "Bank opens a new lending facility", "money", "Business");
const asteroid = article(12, "Scientists measure an asteroid", "space", "Science");

Deno.test("a rating changes the next pick and provides a reason tied to the reader", () => {
  const signal = { ...asteroid, rating: 1, updated_at: date };
  const ranked = rankPicks([bank, rover, asteroid], [signal], { now });
  assert.deepEqual(ranked.map((a) => a.id), [10, 11]);
  assert.match(ranked[0].reason, /Science|space/);
  assert.equal(
    rankPicks([bank, rover], [{ ...signal, rating: -1, saved: true, position: 1 }], { now })[0].id,
    11,
  );
});

Deno.test("learns headline terms across topics and discounts old interactions", () => {
  const old = article(1, "City housing vote", "city", "Politics");
  const newPick = article(20, "Housing costs shift", "desk", "Business");
  const other = article(2, "Weekly earnings season", "other", "Business");
  const signal = { ...old, saved: true, updated_at: date };
  assert.equal(rankPicks([other, newPick], [signal], { now })[0].id, 20);
  const slightlyNewer = { ...other, published: "2026-10-11T09:00:00Z" };
  const olderPick = { ...newPick, published: "2026-10-10T08:00:00Z" };
  assert.equal(
    rankPicks([slightlyNewer, olderPick], [{ ...signal, updated_at: "2024-01-01" }], { now })[0].id,
    2,
  );
});

Deno.test("cold start diversifies the slate, caps its size and excludes repeat headlines", () => {
  const copy = { ...rover, id: 45 };
  const arts = article(13, "Museum unveils sculpture", "arts", "Culture");
  const ranked = rankPicks([copy, rover, asteroid, bank, arts], [], { now, limit: 3 });
  assert.equal(ranked.length, 3);
  assert.equal(new Set(ranked.map((a) => a.topic)).size, 3);
  assert.ok(ranked.every((a) => a.reason === "Discovery from " + a.publisher));
  assert.ok(!rankPicks([copy, bank], [{ ...rover, position: .3 }], { now }).some((a) => a.id === 45));
});

Deno.test("topic tuning and fewer deals change a bounded batch even before feedback", () => {
  const deals = article(1, "Camera on sale", "camera", "Technology");
  const tech = article(3, "A new handheld computer", "gear", "Technology");
  const selected = rankPicks([deals, bank, tech], [], {
    topics: ["Technology"],
    fewerDeals: true,
    now,
    limit: 1,
  });
  assert.equal(selected[0].id, 3);
  assert.equal(selected[0].reason, "You follow Technology");
});

Deno.test("explicit neutral excludes the article without teaching a topic preference", () => {
  const picks = rankPicks([rover, bank, asteroid], [{ ...asteroid, rating: 0, rated: true, position: 1 }], {
    now,
  });
  assert.deepEqual(picks.map((a) => a.id), [10, 11]);
  assert.equal(picks[0].reason, "Discovery from space");
});
