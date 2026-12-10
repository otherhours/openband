import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import script from '../reader/web/story-text.js' with { type: 'text' };

const window = {};
runInNewContext(script, { window, Intl });
const { compose } = window.OpenbandStoryText;
const title = 'Port authority reopens harbor bridge';
const lead = { id: 'lead', source: 'Daily', title };
const detail = 'Commuters can take the eastern crossing again for the first time since winter.';
const independent = 'Engineers replaced fourteen support beams and repainted the railings during the closure.';
const alternate = { id: 'alternate', title: 'Harbor bridge reopens after repairs', source: 'Gazette',
  summary: title + '.', paragraphs: [title + '.', independent] };
const story = { title, title_source: lead.source, articles: [lead, alternate] };

Deno.test('selected outlet text takes priority and the publisher keeps its paragraphs', () => {
  const report = compose(story, alternate, { sourceOnly: true });
  assert.deepEqual(Array.from(report.paragraphs), alternate.paragraphs);
  assert.equal(report.kind, 'article');
  assert.equal(report.source, 'Gazette');
  assert.equal(report.context.length, 0);
  assert.equal(compose(null, { ...lead, excerpt: detail }).paragraphs[0], detail);
});

Deno.test('title echoes and syndicated snippets are suppressed while another report adds a credited detail', () => {
  const copy = { ...lead, summary: title + '. ' + detail + ' Continue reading.' };
  const duplicates = { ...copy, title: 'Harbor bridge reopens for traffic', source: 'Wire' };
  const unrelated = { title: 'Port authority schedules December hearings', source: 'Transit',
    summary: 'Museum commissioners have scheduled several meetings to consider next year’s budget.' };
  const report = compose({ ...story, articles: [copy, unrelated, duplicates, alternate], consensus: { text: detail, outlets: ['Wire'] } }, copy);
  assert.deepEqual(Array.from(report.paragraphs), [detail]);
  assert.equal(report.kind, 'excerpt');
  assert.equal(report.context[0].source, 'Gazette');
  assert.equal(report.context[0].articleId, 'alternate');
  assert.equal(report.context[0].title, alternate.title);
  assert.equal(report.context[0].text, independent);
  assert.ok(!report.context.some(item => ['Wire', 'Transit'].includes(item.source)));
});

Deno.test('sparse and older editions keep ownership of each passage explicit', () => {
  const group = { ...story, articles: [lead], summary: 'An unattributed legacy summary.',
    consensus: { text: detail, outlets: ['Herald'] } };
  assert.equal(compose(group).source, 'Herald');
  assert.equal(compose(group).kind, 'consensus');
  assert.equal(compose(group, lead, { sourceOnly: true }).kind, 'headline');
  assert.deepEqual(Array.from(compose({ ...group, consensus: null }).paragraphs), []);
  assert.equal(compose(story).source, 'Gazette');
  assert.equal(compose(null, null).kind, 'headline');
});

Deno.test('a partial final sentence is removed when a complete excerpt is present', () => {
  assert.deepEqual(Array.from(compose(null, { ...lead, excerpt: detail + ' Residents had been waiting for the…' }).paragraphs), [detail]);
});

Deno.test('near-identical sentences keep different quantities and negations', () => {
  const title = 'The harbor bridge shut for 14 days';
  for (const excerpt of ['The harbor bridge shut for 15 days.', 'The harbor bridge never shut for 14 days.']) {
    assert.deepEqual(Array.from(compose(null, { ...lead, title, excerpt }).paragraphs), [excerpt]);
  }
});

Deno.test('oversized imported paragraphs are bounded and divided between sentences for reading', () => {
  const result = compose(null, { ...lead, paragraphs: [(detail + " ").repeat(500), independent] });
  assert.ok(result.paragraphs.length > 1);
  assert.ok(result.paragraphs.reduce((total, part) => total + part.length, 0) <= 12_000);
  assert.ok(result.paragraphs[result.paragraphs.length - 1].endsWith('…'));
});

Deno.test('indexed bodies keep their closing paragraph, including long reports in saved editions', () => {
  const paragraphs = [detail.repeat(170), 'The final paragraph of the report.'];
  const article = { ...lead, text_source: 'Wayback Machine', paragraphs };
  assert.deepEqual(Array.from(compose(null, article).paragraphs), paragraphs);
});

Deno.test('grouped stories prefer a matching indexed report and outlet-specific links keep the selected outlet', () => {
  const indexed = { ...alternate, title: 'Port authority reopens harbor bridge after repairs', text_source: 'publisher' };
  const unrelated = { ...indexed, title: 'Court issues ruling on opening hours' };
  const group = { ...story, articles: [lead, unrelated, indexed] };
  const { selectArticle } = window.OpenbandStoryText;
  assert.equal(selectArticle(group), indexed);
  assert.equal(selectArticle(group, lead.id), lead);
  assert.equal(selectArticle(group, 'expired'), undefined);
  assert.equal(selectArticle({ ...group, articles: [lead, unrelated] }), lead);
});
