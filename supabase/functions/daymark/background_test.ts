import assert from "node:assert/strict";
import { backgroundPick } from "./background.ts";
import type { ReportingSource } from "./editor_rank.ts";

const cutoff = Date.parse("2026-10-30T09:00:00Z");
const fresh = cutoff - 42 * 3600000;
const lead: ReportingSource = {
  id: 1,
  title: "Greenville River Trail bridge approved",
  domain: "local.example",
  publisher: "Local reporter",
  resolved: 1,
  excerpt: "",
  topic: "U.S.",
  published: "2026-10-29T18:00:00Z",
};
const earlier: ReportingSource = {
  ...lead,
  id: 2,
  title: "How the Greenville River Trail bridge fits the city's walking routes",
  published: "2026-10-15T12:00:00Z",
};

Deno.test("one older source can supply a new, subject-specific angle to the lead", () => {
  const unrelated = {
    ...earlier,
    id: 3,
    title: "How the Charleston river crossing was built",
  };
  const ordinary = {
    ...earlier,
    id: 4,
    title: "Greenville River Trail bridge meeting held",
  };
  assert.equal(
    backgroundPick([lead], [ordinary, unrelated, earlier], cutoff, fresh)?.id,
    2,
  );
  assert.equal(
    backgroundPick([lead], [unrelated, ordinary], cutoff, fresh),
    null,
  );
  assert.equal(
    backgroundPick([lead, { ...earlier, id: 9 }], [earlier], cutoff, fresh),
    null,
  );
  const primary = {
    ...ordinary,
    domain: "transportation.gov",
    publisher: "DOT",
  };
  assert.equal(backgroundPick([lead], [primary], cutoff, fresh)?.id, 4);
});

Deno.test("past cutoffs, future publications and copied dispatches never become background", () => {
  for (const when of [fresh, cutoff + 86400000, cutoff - 29 * 86400000]) {
    assert.equal(
      backgroundPick(
        [lead],
        [{ ...earlier, published: new Date(when).toISOString() }],
        cutoff,
        fresh,
      ),
      null,
    );
  }
  const excerpt =
    "People watched from the river bank as the council engineers surveyed the final crossing and marked the alignment of the new bridge.";
  assert.equal(
    backgroundPick(
      [{ ...lead, excerpt }],
      [{ ...earlier, excerpt: "GREENVILLE (AP) — " + excerpt }],
      cutoff,
      fresh,
    ),
    null,
  );
  assert.equal(
    backgroundPick([lead], [{ ...earlier, id: lead.id }], cutoff, fresh),
    null,
  );
});
