import {
  currentDay,
  distinctReports,
  frontPage,
  freshReports,
  groupStories,
  isEditionDay,
  personalPage,
  publicationWindow,
  sourceNote,
} from "./editor_rank.ts";
import type { EditorialArticle } from "./editor_rank.ts";

function equal(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    );
  }
}

const article = (
  id: number,
  fields: Partial<EditorialArticle> = {},
): EditorialArticle => ({
  id,
  title: "",
  excerpt: "",
  publisher: "Test",
  domain: "example.com",
  topic: "World",
  image: "",
  published: "2026-11-28T14:10:01+00:00",
  resolved: 1,
  priority: 3,
  following: 0,
  follow_name: null,
  body_chars: 2400,
  ...fields,
});

Deno.test("groups BBC and AP reports with differently worded headlines", () => {
  const bbc = article(1, {
    title:
      "Afghanistan explosion kills 10 students and injures more than 100, official says",
    excerpt: "Officials said the blast happened near an explosives depot.",
    publisher: "BBC News",
    domain: "bbc.co.uk",
  });
  const bbcAlias = article(2, { ...bbc, id: 2, domain: "bbc.com" });
  const ap = article(3, {
    title:
      "An explosion at a school in eastern Afghanistan kills 10, wounds 110",
    excerpt: "Officials described a blast near a school.",
    publisher: "Associated Press",
    domain: "apnews.com",
  });
  const other = article(4, {
    title: "An observatory measures light from a nearby planet",
    topic: "Science",
  });
  const key = (domain: string) => domain.startsWith("bbc.") ? "bbc" : domain;
  const front = frontPage(
    [bbc, bbcAlias, ap, other],
    Date.parse(bbc.published),
    key,
  );
  equal(front[0].coverage.map(({ id }) => id), [1, 3]);
  equal(front.length, 2);
});

Deno.test("an old headline does not group into a different event date", () => {
  const headline = "An observatory measures light from a nearby planet";
  const first = article(1, {
    title: headline,
    published: "2026-11-26T10:00:00+00:00",
  });
  const second = article(2, {
    title: headline,
    published: "2026-11-28T10:00:00+00:00",
  });
  equal(groupStories([first, second]).length, 2);
});

Deno.test("For You respects follows, existing headlines and article feedback", () => {
  const articles = [
    article(1, { topic: "Science" }),
    article(2, { title: "Compiler update", topic: "Technology", following: 1, follow_name: "Tech Desk" }),
    article(3, { title: "New telescope", topic: "Science" }),
    article(4, { topic: "World" }),
  ];
  const shown = new Set(["1"]);
  const follows = new Set(["Science"]);
  const cutoff = Date.parse(articles[0].published);
  const feedback = [{
    ...articles[2],
    value: -1,
    rated: articles[2].published,
  }];
  equal(personalPage(articles, shown, follows, feedback, cutoff), [
    { articleId: 2, reason: "You follow Tech Desk" },
  ]);
  equal(
    personalPage(articles, shown, follows, [], cutoff).map(({ articleId }) =>
      articleId
    ),
    [2, 3],
  );
});

Deno.test("edition cutoff uses the selected local date across daylight saving", () => {
  const zone = "America/New_York";
  const recent = new Date("2026-11-02T04:59:59.500Z");
  equal(currentDay(zone, recent), "2026-11-01");
  equal(
    publicationWindow("2026-11-01", recent, zone).before.toISOString(),
    "2026-11-02T05:00:00.000Z",
  );
  const now = new Date("2026-11-03T22:44:00Z");
  equal(
    publicationWindow("2026-11-01", now, zone).cutoff,
    Date.parse("2026-11-02T05:00:00Z"),
  );
  equal(
    publicationWindow("2026-03-08", now, zone).cutoff,
    Date.parse("2026-03-09T04:00:00Z"),
  );
  equal(isEditionDay("2026-02-30"), false);
});

Deno.test("discovery reserves one slot and shopping preferences preserve other technology", () => {
  const pool = Array.from({ length: 6 }, (_, i) =>
    article(i + 1, {
      title: i === 0 ? "The best holiday deals" : variedHeadlines[i],
      topic: "Technology",
      domain: "publisher" + i,
    }));
  pool.push(
    article(7, {
      title: "A botanical field notebook",
      topic: "Science",
      domain: "garden.example",
    }),
  );
  const picks = personalPage(
    pool,
    new Set(),
    new Set(["Technology"]),
    [],
    Date.parse(pool[0].published),
    true,
  );
  equal(picks.length, 6);
  equal(picks.some(p => p.articleId === 1), false);
  equal(picks[4].reason, "Discovery from Test");
});

Deno.test("collapses reheadlined dispatches but keeps independent coverage with shared names", () => {
  const first = article(20, {
    title: "Steel arches arrive for downtown trail crossing",
    excerpt:
      "City workers gathered by the river on Monday morning as the first three sections of the bridge arrived by barge from upriver.",
  });
  const copy = article(21, {
    title: "A bridge comes to town",
    excerpt: "GREENVILLE (AP) — " + first.excerpt,
  });
  const other = article(22, {
    title: "Steel arches arrive for downtown trail crossing",
    excerpt:
      "The neighbors can now see the trail alignment from their kitchens. Our reporter walked the route with three families.",
  });
  equal(distinctReports([first, copy, other]).map((a) => a.id), [20, 22]);
});

Deno.test("source questions preserve attribution and avoid inventing a contribution", () => {
  const release = article(23, {
    domain: "science.nasa.gov",
    publisher: "NASA",
    excerpt: "A new launch date will be announced after the review.",
  });
  equal(sourceNote(release, false), {
    question: "What does NASA say directly?",
    role: "Primary source",
    contribution: release.excerpt,
  });
  const ordinary = article(24, {
    domain: "nasa.gov.example",
    publisher: "Newsroom",
  });
  equal(sourceNote(ordinary, false), {
    question: "What does Newsroom report?",
    role: "Reporting",
    contribution: null,
  });
  const interview = article(25, {
    title: "Interview: What comes next for the telescope?",
  });
  equal(sourceNote(interview, false).question, interview.title);
});

Deno.test("a returning reader gets one new story when six of yesterday’s seven leads recur", () => {
  const prior = Array.from({length: 7}, (_, i) => article(i + 1, {title: "Local council votes on district " + i}));
  const update = article(20, {title: "Coalition talks collapse after the council vote"});
  const pool = [...prior.slice(0, 5), {...prior[5], id: 19}, update];
  const fresh = freshReports(pool, prior);
  equal(frontPage(fresh, Date.parse(update.published), domain => domain).map(story => story.lead.id), [20]);
  equal(freshReports(prior, prior), []);
});

Deno.test("following a source does not admit its deal roundup or interactive predictor", () => {
  const pool = ["Best Cyber Monday Nintendo Switch 2 Deals", "Premier League predictor - play and see how the table could look!",
    "Kindle Paperwhite review: Page-turn buttons are back", "Mars rover identifies a new rock formation"].map(
    (title, i) => article(i + 1, {title, following: 1}),
  );
  equal(personalPage(pool, new Set(), new Set(), [], Date.parse(pool[0].published)).map(pick => pick.articleId), [3, 4]);
});

const variedHeadlines = [
  'Library opens a neighborhood branch',
  'Transit workers reach pay agreement',
  'Rainfall restores mountain wetlands',
  'Telescope maps a distant galaxy',
  'Voters approve the school budget',
  'Cricket captain announces retirement',
  'Archaeologists uncover a Roman bath',
  'Festival premieres a documentary',
];

Deno.test("thin priority coverage gets a five-story briefing without consuming the whole pool", () => {
  const pool = variedHeadlines.map((title, i) =>
    article(i + 1, { title, priority: 1, domain: 'outlet' + i })
  );
  const select = (input: EditorialArticle[]) =>
    frontPage(input, Date.parse(pool[0].published), domain => domain);
  equal(select(pool).length, 5);
  pool[6].priority = 3;
  const mixed = select(pool);
  equal(mixed.length, 5);
  equal(mixed[0].lead.id, 7);
  equal(select(pool.slice(2, 4)).length, 2);
  equal(select(pool.map(item => ({ ...item, priority: 3 }))).length, 7);
});

Deno.test("a cold start and a thin personal pool can fill a finite discovery slate", () => {
  const pool = variedHeadlines.map((title, i) =>
    article(i + 1, { title, topic: 'Desk ' + i, domain: 'outlet' + i })
  );
  const cutoff = Date.parse(pool[0].published);
  const shown = new Set(['8']);
  const cold = personalPage(pool, shown, new Set(), [], cutoff);
  equal(cold.length, 7);
  equal(cold.every(item => item.reason.startsWith("Discovery from ")), true);
  const warm = personalPage(pool, shown, new Set(['Desk 6']), [], cutoff);
  equal(warm.length, 7);
  equal(warm[0].articleId, 7);
  equal(warm.some(item => item.articleId === 8), false);
});

Deno.test("a broad-follow edition has twenty different events and readable picks", () => {
  const pool = Array.from({length: 25}, (_, i) => article(i + 1, {
    title: "Subject" + i, topic: "Science", publisher: "Desk" + i, domain: "desk" + i,
    following: Number(i < 12),
  }));
  pool.push({...pool[0], id: 40}, {...pool[1], id: 41, title: "Empty report", body_chars: 0});
  const picks = personalPage(pool, new Set(["1"]), new Set(["Science"]), [], Date.parse(pool[0].published));
  equal(picks.length, 20);
  equal(picks.some(p => [1, 40, 41].includes(Number(p.articleId))), false);
  equal([4,9,15].every(i => picks[i].reason.startsWith("Discovery from")), true);
});
