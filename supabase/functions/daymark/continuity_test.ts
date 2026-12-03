import { linkAppearance, readDecision, readProgress } from "./continuity.ts";
import type { Appearance } from "./continuity.ts";

function story(id: number, title: string, sourceId = id): Appearance {
  return {
    id,
    thread_id: id,
    topic: "Science",
    sources: [{ id: sourceId, title, publisher: "News" }],
  };
}
function check(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    );
  }
}

Deno.test("an attributed measurement updates a followed subject while repeated coverage stays quiet", () => {
  const collision = story(1, "NASA DART mission hits asteroid Dimorphos");
  const result = story(
    2,
    "NASA confirms DART impact shortened Dimorphos orbit by 32 minutes",
  );
  const repeated = story(
    3,
    "NASA finds DART shortened the orbit of Dimorphos by 32 minutes",
  );
  const reference = { ...result, thread_id: collision.id };
  check(linkAppearance(result, [collision]), { thread_id: 1, article_id: 2 });
  check(linkAppearance(repeated, [collision, reference]), {
    thread_id: 1,
    article_id: null,
  });
  check(linkAppearance(story(4, result.sources[0].title, 2), [reference]), {
    thread_id: 1,
    article_id: null,
  });
  const newEstimate = story(
    5,
    "NASA measures Dimorphos orbit shift from DART at 33 minutes",
  );
  check(linkAppearance(newEstimate, [reference]), {
    thread_id: 1,
    article_id: 5,
  });
});

Deno.test("a later award is distinct from the initial vote and speculation about the award", () => {
  const approval = story(
    10,
    "Greenville approves Swamp Rabbit trail extension",
  );
  const prediction = story(
    11,
    "Greenville could award Swamp Rabbit trail extension contract",
  );
  const next = story(
    12,
    "Greenville awards Swamp Rabbit trail extension contract",
  );
  check(linkAppearance(prediction, [approval]), {
    thread_id: 10,
    article_id: null,
  });
  check(linkAppearance(next, [approval, { ...prediction, thread_id: 10 }]), {
    thread_id: 10,
    article_id: 12,
  });
  const copy = story(
    13,
    "Greenville signed a contract for the Swamp Rabbit trail extension",
  );
  check(linkAppearance(copy, [approval, { ...next, thread_id: 10 }]), {
    thread_id: 10,
    article_id: null,
  });
});

Deno.test("ambiguous subjects and unspecific headline phrasing are left as standalone stories", () => {
  const original = story(1, "City Council approves harbor spending budget");
  const different = story(2, "City Council passes harbor budget for roadworks");
  check(linkAppearance(different, [original]), { thread_id: 2, article_id: 2 });
  const conflict = [
    story(3, "NASA DART team launches new satellite"),
    story(4, "NASA DART team launches new satellite"),
  ];
  check(
    linkAppearance(story(5, "NASA DART team launches new satellite"), conflict),
    { thread_id: 5, article_id: 5 },
  );
});

Deno.test("edition decisions accept legacy string keys and reject dates/items outside the format", () => {
  check(readDecision("2026-11-30/edition", "25", "Saved"), {
    day: "2026-11-30",
    section: "edition",
    item_id: 25,
    value: "Saved",
  });
  check(readDecision("2026-02-30/for-you", 25, "Read"), null);
  check(readDecision("2026-02-10/for-you", "025", "Read"), null);
  check(readDecision("2026-02-10/for-you", 25, "Viewed"), null);
});
Deno.test("progress validates precise and fallback positions and bounds future device times", () => {
  const updated_at = "2026-11-30T15:00:00.000Z";
  const now = Date.parse(updated_at);
  check(
    readProgress(
      { position: 0.3, paragraph: 14, offset: 0.12, updated_at },
      now,
    ),
    { position: 0.3, paragraph: 14, offset: 0.12, updated_at },
  );
  check(readProgress({ position: 0.4, updated_at }, now), {
    position: 0.4,
    paragraph: null,
    offset: null,
    updated_at,
  });
  check(readProgress({ position: 0.3, paragraph: 2, updated_at }, now), null);
  check(readProgress({ position: -1, updated_at }, now), null);
  check(readProgress({ position: 0.3, updated_at }, now - 3600000), null);
});
