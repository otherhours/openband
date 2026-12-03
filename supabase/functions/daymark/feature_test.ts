import assert from "node:assert/strict";
import { type FeatureCandidate, featurePick } from "./feature.ts";

const piece: FeatureCandidate = {
  id: 1,
  url: "https://example.org/science",
  title: "Inside the observatory",
  excerpt: "",
  publisher: "Example",
  topic: "Science",
  following: 0,
  body: "<p>" + "observatory ".repeat(1100) + "</p>",
};

Deno.test("features only complete long reads, estimating time from visible words", () => {
  const preview = {
    ...piece,
    id: 2,
    body: piece.body + '<p><a href="/science">Continue reading</a></p>',
  };
  const photo = {
    ...piece,
    id: 3,
    body: '<img alt="' + "words ".repeat(3000) + '">',
  };
  const deal = { ...piece, id: 4, title: "Black Friday deals" };
  assert.equal(featurePick([preview, photo, deal], new Set()), null);
  const selected = featurePick(
    [preview, photo, deal, piece],
    new Set(["Science"]),
  );
  assert.equal(selected?.article.id, 1);
  assert.equal(selected?.minutes, 5);
  assert.match(selected?.reason ?? "", /your interests/);
});
