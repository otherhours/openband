// Built without the private reader fixtures so shape checks cover both formats.
const generated = "2026-12-14T12:00:00Z";
const bar = {left: 1, lean_left: 0, center: 1, lean_right: 0, right: 0, unrated: 0};
const titles = [
  "NASA’s new telescope finds a planet with two suns",
  "How interest rates are reshaping the housing market",
  "Artists open a new theater in a former train station",
  "Japan hosts trade talks with China and South Korea",
  "Microsoft brings new accessibility features to Windows",
  "Senate approves changes to election law",
  "Researchers discover a deep sea coral reef",
  "OpenAI releases new software for developers",
  "The future of international space exploration",
  "Apple updates the design of its latest iPhone",
  "What the latest bank merger means for savers",
  "Europe votes on a new climate agreement",
];
const sources = ["Semafor", "Riverside Journal"].map((name, i) => ({
  id: i ? "rj" : "semafor", name, lean_slug: i ? "left" : "center", owner: name,
  country: "US", factuality: "high", article_count: titles.length, feeds: 1, feeds_ok: 1,
}));
const owners = sources.map(source => [source.name, 1]);
const stories = titles.map((title, i) => ({
  id: "s" + String(i).padStart(12, "0"), title, title_source: sources[0].name,
  rank: titles.length - i, first_published: generated, last_published: generated,
  article_count: 2, outlet_count: 2, skew: 0, bar, camp_counts: {left: 1, center: 1},
  countries: ["US"], owners, blindspot: null,
  articles: sources.map((source, j) => ({
    id: String(i * 2 + j).padStart(16, "0"), source_id: source.id, source: source.name,
    lean_slug: source.lean_slug, lean_label: j ? "Left" : "Center",
    title: j && !i ? "Two suns light up a distant planet discovered by NASA" : title,
    published: generated, url: "https://example.org/" + source.id + "/" + i,
  })),
}));
export const edition = {
  format: "openband-public-v1",
  meta: {generated, bar, top_owners: owners, pools: {left: 8, center: 6, right: 10},
    article_count: 2 * titles.length, story_count: titles.length},
  stories, sources, reads: [stories[0].articles[0]],
  newsletters: [{ name: "Dispatch", topic: "Space", status: "feed",
    issues: [{title: "Field notes", published: generated, url: "https://example.org/letter"}] }],
};
const channel = {id: "UCAAAAAAAAAAAAAAAAAAAAAA", name: "Field trips"};
export const watch = {
  channels: [channel], stale_channels: [],
  videos: [{id: "Ab12Cd34Ef5", title: "A walk around the observatory", channel_id: channel.id,
    published: generated, thumbnail: "https://i.ytimg.com/vi/Ab12Cd34Ef5/mqdefault.jpg"}],
};

export const following = {
  format: "openband-following-v1",
  generated: edition.meta.generated,
  items: [edition.stories[0].articles[0]],
};
