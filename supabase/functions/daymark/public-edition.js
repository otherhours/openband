import catalog from './subjects.json' with { type: 'json' };

// Closed shapes at both publication and anonymous delivery. A new field in
// the private reader must never implicitly become part of the public API.
const text = v => typeof v === "string" && v.length <= 600;
const number = v => typeof v === "number" && Number.isFinite(v);
const date = v => typeof v === "string" && Number.isFinite(Date.parse(v));
const optional = (check) => v => v == null || check(v);
const list = (check, minimum = 0) => v =>
  Array.isArray(v) && v.length >= minimum && v.every(check);
const shape = (fields) => value => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value;
  return Object.keys(record).every(key => Object.hasOwn(fields, key)) &&
    Object.entries(fields).every(([key, check]) => check(record[key]));
};

const link = value => {
  if (typeof value !== "string" || value.length > 4096 || !URL.canParse(value)) return false;
  const url = new URL(value);
  return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password &&
    !/(^|\.)archive\.(org|today|is|ph|md|vn|fo|li)\.*$/i.test(url.hostname);
};
const ownerCounts = list(v => Array.isArray(v) && v.length === 2 && text(v[0]) && number(v[1]));
const camps = shape({left: optional(number), center: optional(number), right: optional(number)});
const bar = shape({left: number, lean_left: number, center: number, lean_right: number,
  right: number, unrated: number});
const id = value => typeof value === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
const tags = optional(v => Array.isArray(v) && v.length <= 12 &&
  v.every(label => typeof label === "string" && Object.hasOwn(catalog, label)));
const article = shape({
  tags,
  id, title: text, url: link, source_id: text, source: text, published: optional(date),
  lean_slug: optional(text), lean_label: optional(text),
});
const story = shape({
    id, title: text, title_source: text, first_published: optional(date), last_published: optional(date),
    rank: number, outlet_count: number, article_count: number, countries: list(text), bar,
    owners: ownerCounts, camp_counts: camps, blindspot: v => v === null || v === "left" || v === "right",
    skew: number, articles: list(article, 2),
});

export function publicItem(item) {
  return story(item) || article(item);
}

const news = shape({
  format: v => v === "openband-public-v1",
  meta: shape({generated: date, pools: camps, bar, top_owners: ownerCounts, article_count: number, story_count: number}),
  stories: list(story, 1),
  reads: list(article, 1),
  sources: list(shape({id: text, name: text, lean_slug: text, owner: text, country: text,
    factuality: text, article_count: number, feeds: number, feeds_ok: number}), 1),
  newsletters: list(shape({name: text, topic: text, status: text,
    issues: list(shape({title: text, url: link, published: optional(date)}))})),
});
const channel = v => typeof v === "string" && /^UC[\w-]{22}$/.test(v);
const watch = shape({
  channels: list(shape({id: channel, name: text, handle: optional(text)}), 1),
  videos: list(shape({tags, id: v => typeof v === "string" && /^[\w-]{11}$/.test(v),
    title: text, channel_id: channel, published: date, duration_seconds: optional(number),
    thumbnail: v => typeof v === "string" && /^https:\/\/i\.ytimg\.com\/vi\/[\w-]{11}\/mqdefault\.jpg$/.test(v)}), 1),
  stale_channels: list(channel),
});

export function validatePublic(part, data) {
  if (!(part === "news" ? news : watch)(data)) {
    throw Error("Invalid public " + part + " edition. Refusing to share this payload.");
  }
}

// The old reader has a closed schema and must keep working during rollout.
export function withoutTags(part, data) {
  const strip = ({ tags, ...item }) => item;
  if (part === "watch") return { ...data, videos: data.videos.map(strip) };
  return { ...data, reads: data.reads.map(strip),
    stories: data.stories.map(s => ({ ...s, articles: s.articles.map(strip) })) };
}
