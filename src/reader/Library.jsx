import React from 'react';
import { remember, plural, shortDate, locationFor, articlePath } from './model.js';
import {
  glyph,
  link,
  empty,
  backLink,
  bookmark,
  storyReaction,
  topicTag,
  storyBookmark,
} from './controls.jsx';

export function SavedPage({ items }) {
  return (
    <div className="management-page">
      <header className="management-header">
        <div className="kicker">{glyph('bookmark')} Saved</div>
        <h1>
          Your <em>collection.</em>
        </h1>
        <p>{plural(items.length, 'saved item')}</p>
      </header>
      {items.length ? (
        <div className="saved-list">
          {items.map((article) => {
            if (article.kind === 'story')
              return (
                <article key={article.kind + ':' + article.id} className="saved-row">
                  <div className="lineup-story">
                    {topicTag(article.topic)}
                    <h2>
                      {link(article.title, locationFor({ date: article.day, story: article.id }), '', true)}
                    </h2>
                  </div>
                  {storyBookmark({ ...article, multi: true, saved: true })}
                </article>
              );
            remember(article);
            return (
              <article key={article.kind + ':' + article.id} className="saved-row">
                <div>
                  <div className="lineup-meta">
                    {topicTag(article.topic)}
                    <span>/</span>
                    {article.publisher}
                  </div>
                  <h2>
                    {link(
                      article.title,
                      articlePath(article, { page: 'saved' }),
                      '',
                      true,
                      `saved-${article.id}`,
                    )}
                  </h2>
                </div>
                {bookmark(article)}
              </article>
            );
          })}
        </div>
      ) : (
        empty(
          'Keep a good find',
          'Bookmark a story or an individual article to find it here.',
          link('Browse the edition', locationFor({}), 'primary'),
        )
      )}
    </div>
  );
}

export function FollowingPage({ data }) {
  for (const item of data.resume) remember(item);
  return (
    <div className="management-page following-page">
      <header className="management-header">
        <div className="kicker">{glyph('wave')} Your reading</div>
        <h1>
          Following<em>.</em>
        </h1>
      </header>
      <section className="updates-panel">
        <h2>Stories you follow</h2>
        {data.threads.length
          ? data.threads.map(threadRow)
          : empty(
              'Follow a developing story',
              'Choose “Follow story” on a story page to keep up with new developments.',
              link('Browse the edition', locationFor({}), 'action-button'),
            )}
      </section>
      {data.resume.length ? (
        <section className="updates-panel">
          <h2>Continue reading</h2>
          {data.resume.map((item) => (
            <article key={item.id} className="thread-row">
              <div className="eyebrow">
                {item.publisher} · {Math.round(item.position * 100)}% read
              </div>
              <h3>{link(item.title, articlePath(item, { page: 'following' }), '', true)}</h3>
            </article>
          ))}
        </section>
      ) : (
        ''
      )}
    </div>
  );
}

export function PicksPage({ day, batch }) {
  const remaining = batch.recommendations.filter((article) => !Object.hasOwn(batch.rated, article.id)).length;
  return (
    <section className="management-page next-picks">
      {backLink(locationFor({ date: day }), 'Back to the edition')}
      <header className="management-header">
        <h1>
          Your next <em>stories.</em>
        </h1>
        <p>
          {batch.recommendations.length
            ? plural(batch.recommendations.length, 'pick') + ' for ' + shortDate(day)
            : 'You’ve reached the end of the available picks for this edition.'}
        </p>
      </header>
      <div className="saved-list">
        {batch.recommendations.map((article) => {
          remember(article);
          const rated = batch.rated[article.id];
          return (
            <article key={article.id} className="pick-row saved-row">
              <div>
                <div className="lineup-meta">
                  {topicTag(article.topic)}
                  <span>{article.publisher}</span>
                </div>
                <h2>{link(article.title, articlePath(article, { page: 'picks', date: day }), '', true)}</h2>
                {article.excerpt ? <p className="brief-excerpt">{article.excerpt}</p> : ''}
                <p className="pick-reason">{article.reason}</p>
                {rated !== undefined ? (
                  <small>Rated · {rated === 1 ? 'Like' : rated === -1 ? 'Dislike' : 'Neutral'}</small>
                ) : (
                  ''
                )}
              </div>
              <div className="lineup-actions">
                {bookmark(article)}
                <details className="skip-story">
                  <summary className="quiet-button">{rated === undefined ? 'Rate' : 'Edit rating'}</summary>
                  {storyReaction('How was this pick?', 'Read', '', article.id, rated)}
                </details>
              </div>
            </article>
          );
        })}
      </div>
      <div className="tuned-actions">
        {batch.recommendations.length === 3 && !remaining && batch.served.length < 90 ? (
          <button type="button" className="action-button" data-action="more-picks">
            Get another set
          </button>
        ) : (
          ''
        )}
        {remaining ? (
          <span className="quiet">{plural(remaining, 'pick')} left to rate</span>
        ) : batch.recommendations.length && batch.recommendations.length < 3 ? (
          <span className="quiet">All available picks covered.</span>
        ) : (
          ''
        )}
        {link('Tune my interests', locationFor({ page: 'sources' }), 'subtle-link')}
      </div>
    </section>
  );
}

export function threadRow(thread) {
  const latest = thread.latest;
  if (!latest) return '';
  const href = locationFor({ date: latest.day, story: latest.story_id });
  return (
    <article key={thread.id} className="thread-row">
      <div className="eyebrow">
        {shortDate(latest.day)}
        {thread.unread ? ' · New development' : ''}
      </div>
      <h3>{link(latest.title, href, '', true)}</h3>
      <p>
        {[thread.title !== latest.title ? thread.title : '', latest.publisher].filter(Boolean).join(' · ')}
      </p>
    </article>
  );
}

export function libraryTabs(page) {
  return (
    <nav className="library-tabs" aria-label="Library sections">
      {['saved', 'following'].map((key) => (
        <a
          key={key}
          data-nav=""
          href={locationFor({ page: key })}
          aria-current={page === key ? 'page' : undefined}
        >
          {key === 'saved' ? 'Saved' : 'Followed stories'}
        </a>
      ))}
    </nav>
  );
}
