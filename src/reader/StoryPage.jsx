import React from 'react';
import {
  offline,
  pilot,
  httpURL,
  plural,
  shortDate,
  locationFor,
  articlePath,
  editionKey,
  editionBack,
} from './model.js';
import { glyph, link, backLink, storyReaction, cardReaction } from './controls.jsx';

export function StoryPage({ story, edition, thread, decisions }) {
  const route = locationFor({ date: edition.day });
  const first = story.coverage[0];
  const history = thread?.developments || [];
  const additional = story.coverage
    .slice(1)
    .map((article, i) => dossierSource(article, story, edition.day, i + 1));
  const value = decisions[editionKey(edition.day, false)]?.[story.id];
  return (
    <article className="reading-page dossier">
      {backLink(route, editionBack(edition.day))}
      <header className="reading-header dossier-header">
        <div className="eyebrow">
          {story.topic}
          <span className="middle-dot">·</span>
          {shortDate(edition.day)}
        </div>
        <h1>{story.title}</h1>
        {storyIntro(story)}
        <div className="tuned-actions">
          {first
            ? link(
                <>
                  {'Read the lead reporting '}
                  {glyph('book')}
                </>,
                articlePath(first, { date: edition.day, story: story.id }),
                'primary',
                true,
                'read-reporting',
              )
            : ''}
          {thread ? (
            <button
              type="button"
              className="action-button"
              data-action="follow-thread"
              data-thread={thread.id}
              data-story={story.id}
              aria-pressed={Boolean(thread.following)}
            >
              {glyph('wave')} <span>{thread.following ? 'Following story' : 'Follow story'}</span>
            </button>
          ) : (
            ''
          )}
        </div>
      </header>
      <div className="dossier-grid">
        <section className="dossier-sources">
          <h2>Inside the story</h2>
          {additional.slice(0, 2)}
          {additional.length > 2 ? (
            <details className="more-sources">
              <summary>Show {plural(additional.length - 2, 'more source')}</summary>
              {additional.slice(2)}
            </details>
          ) : (
            ''
          )}
          {(story.evidence || []).map(evidenceLink)}
        </section>
        {history.length > 1 ? (
          <aside className="story-history">
            <h2>Story so far</h2>
            <ol>
              {history.map((dev) => (
                <li key={dev.story_id}>
                  <time dateTime={dev.day}>{shortDate(dev.day)}</time>
                  {dev.story_id === story.id ? (
                    <strong>{dev.title}</strong>
                  ) : (
                    link(dev.title, locationFor({ date: dev.day, story: dev.story_id }), '', true)
                  )}
                  {dev.publisher ? <small>{dev.publisher}</small> : ''}
                </li>
              ))}
            </ol>
          </aside>
        ) : (
          ''
        )}
      </div>
      <div className="edition-decisions">
        {value
          ? cardReaction(value, edition.ratings?.[editionKey(edition.day, false)]?.[story.id], story.id)
          : storyReaction('Rate to finish this story', 'Read')}
      </div>
    </article>
  );
}

function storyIntro(story) {
  if (!story.excerpt) return '';
  return (
    <>
      <p className="reading-dek">{story.excerpt}</p>
      {story.credit ? <p className="publisher-credit">Excerpt from {story.credit}</p> : ''}
    </>
  );
}

export function coverageTitle(article) {
  const generic = /^(what does .+ report|what happened|what is the background)\?$/i;
  return article.question && !generic.test(article.question) ? article.question : article.title;
}

function evidenceLink(source) {
  const guide = offline?.guide || '/pilot-dart-field-guide.pdf';
  const localGuide = pilot && source.url?.split('#')[0] === guide;
  const url = localGuide ? new URL(source.url, location.href) : httpURL(source.url);
  if (!url || (!localGuide && !url.pathname.toLowerCase().endsWith('.pdf'))) return '';
  const page = Number(source.page);
  if (Number.isInteger(page) && page > 0) url.hash = 'page=' + page;
  return (
    <a key={url.href} className="source-question" aria-label={source.title} href={url.href}>
      <span className="eyebrow">{localGuide ? 'Field guide' : 'Primary document'}</span>
      <h3>
        {source.title} {glyph('book')}
      </h3>
      <span className="publisher-name">
        {[source.publisher, page > 0 ? `Page ${page}` : 'PDF'].filter(Boolean).join(' · ')}
      </span>
    </a>
  );
}

function dossierSource(article, story, day, index) {
  const href = articlePath(article, { date: day, story: story.id });
  const question = coverageTitle(article);
  const meta = [article.author || article.byline, article.publisher].filter(Boolean);
  if (/^\d{4}-\d\d-\d\d/.test(article.published || '')) meta.push(shortDate(article.published.slice(0, 10)));
  return (
    <a
      key={article.id}
      className="source-question"
      href={href}
      data-nav=""
      data-detail=""
      id={`coverage-${story.id}-${article.id}`}
    >
      <span className="eyebrow">
        {(article.is_background ? 'Earlier · ' : '') +
          (article.role || (index === 0 ? 'Lead reporting' : 'Coverage'))}
      </span>
      <h3>
        {question} {glyph('next')}
      </h3>
      {article.contribution && article.contribution !== story.excerpt && article.contribution !== question ? (
        <p>{article.contribution}</p>
      ) : (
        ''
      )}
      {question !== article.title ? <span className="source-title">{article.title}</span> : ''}
      <span className="publisher-name">{meta.join(' · ')}</span>
    </a>
  );
}
