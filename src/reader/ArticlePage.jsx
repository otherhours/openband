import React from 'react';
import {
  pilot,
  archiveStates,
  remember,
  shortDate,
  formatDate,
  locationFor,
  articlePath,
  editionKey,
  editionItems,
  editionBack,
  readingSizes,
  astronomyPicture,
} from './model.js';
import {
  glyph,
  link,
  external,
  backLink,
  feedbackButtons,
  bookmark,
  storyReaction,
  channelNumber,
} from './controls.jsx';
import { coverageTitle } from './StoryPage.jsx';
import { Region } from './render.jsx';

export function ArticlePage({ article, params, edition, readingSize, readingLog, decisions, pickRating }) {
  const index = edition?.stories.findIndex((item) => item.id === Number(params.story)) ?? -1;
  const story = edition?.stories[index];
  const personal = params.view === 'for-you';
  const recommendations = edition?.recommendations ?? [];
  const position = personal ? recommendations.findIndex((item) => item.id === article.id) : index;
  const total = personal ? recommendations.length : (edition?.stories.length ?? 0);
  const list = position >= 0 ? editionItems(edition, personal) : [];
  const ratings = edition?.ratings?.[editionKey(edition.day, personal)] || {};
  const log = edition?.decisions?.[editionKey(edition.day, personal)] || {};
  const remaining = [...list.slice(position + 1), ...list.slice(0, position)];
  const prior = readingLog[editionKey(params.date, true)];
  const opened = new Set(Array.isArray(prior) ? prior.map(String) : []);
  const next = remaining.find((item) =>
    personal
      ? !opened.has(String(item.id)) && !log[item.id] && !decisions[editionKey(params.date, true)]?.[item.id]
      : !log[item.id] || !Object.hasOwn(ratings, item.id),
  );
  const nextHref = next?.href || locationFor({ date: params.date, view: personal ? 'for-you' : '' });
  const series = astronomyPicture(article);
  const published = new Date(article.published);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(article.published)
    ? shortDate(article.published)
    : article.published && !Number.isNaN(published.getTime())
      ? new Intl.DateTimeFormat('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        }).format(published)
      : '';
  const coverage = params.story && params.view !== 'front-page';
  const target = coverage
    ? locationFor({ date: params.date, story: params.story })
    : params.page === 'picks'
      ? locationFor({ page: 'picks', date: params.date })
      : ['following', 'saved'].includes(params.page)
        ? locationFor({ page: params.page })
        : locationFor({ date: params.date, view: params.view === 'for-you' ? params.view : '' });
  const back = coverage
    ? 'Back to the story'
    : params.page === 'picks'
      ? 'Back to your picks'
      : params.page === 'following'
        ? 'Back to Following'
        : params.page === 'saved'
          ? 'Back to saved'
          : editionBack(params.date);
  return (
    <div className="reading-page" data-size={readingSize} data-astronomy={series ? '' : undefined}>
      {personal && position >= 0 ? (
        ''
      ) : (
        <div className="reader-location">
          {backLink(
            target,
            personal ? 'Back to For You' + (params.date ? ' · ' + shortDate(params.date) : '') : back,
          )}
          {position >= 0 ? (
            <span>
              {personal ? 'For you' : 'Daily dial'} · {position + 1} of {total}
            </span>
          ) : (
            ''
          )}
        </div>
      )}
      <header className="reading-header">
        <div className="eyebrow">{series ? 'Astronomy Picture of the Day' : article.topic}</div>
        <h1>
          {series
            ? article.title.replace(/^APOD:\s*(?:\d{4} [A-Za-z]+ \d{1,2} [–—-]\s*)?/i, '')
            : article.title}
        </h1>
        <div className="reader-byline">
          {article.author || article.byline ? <span>{article.author || article.byline}</span> : ''}
          {pilot && article.byline === 'Openband science desk' ? ' · Based on ' : ''}
          {external(article.publisher, article.url, 'publisher-link') || article.publisher}
          {date ? <time dateTime={article.published}>{date}</time> : ''}
          {bookmark(article)}
          {typeControl(readingSize)}
        </div>
      </header>
      {story && params.view === 'front-page' && (story.thread_id || story.coverage.length > 1)
        ? link(
            <>
              {'Story background and references '}
              {glyph('layers')}
            </>,
            locationFor({ date: params.date, story: story.id }),
            'subtle-link',
            true,
          )
        : ''}
      {readerBlock(article)}
      {position >= 0 ? (
        <nav className="next-story" aria-label="Continue the edition">
          {personal ? (
            <button className="primary" data-action="finish-personal" data-next={nextHref}>
              {next ? 'Mark read & continue' : 'Finish edition'}
            </button>
          ) : (
            ''
          )}
          {storyReaction(
            next ? 'Rate this story and continue' : 'Rate this story to finish the edition',
            'Read',
            nextHref,
            '',
            ratings[list[position].id],
          )}
          {next ? <small>Up next · {next.title}</small> : ''}
        </nav>
      ) : params.page === 'picks' ? (
        storyReaction('Rate this story to return to your picks', 'Read', '', article.id, pickRating)
      ) : (
        ''
      )}
      {story?.coverage.length > 1 ? (
        <aside className="related-coverage" aria-label="Compare sources">
          <h2>Keep exploring this story</h2>
          <ul>
            {story.coverage
              .filter((candidate) => candidate.id !== article.id)
              .map((candidate) => (
                <li key={candidate.id}>
                  <span className="eyebrow">{candidate.publisher}</span>
                  {link(
                    coverageTitle(candidate),
                    articlePath(candidate, { date: params.date, story: params.story }),
                    '',
                    true,
                    `related-${candidate.id}`,
                  )}
                </li>
              ))}
          </ul>
        </aside>
      ) : (
        ''
      )}
      {position < 0 && params.page !== 'picks' ? (
        <section className="article-feedback">
          <h2>More stories like this?</h2>
          <div className="reader-feedback" data-controls="">
            {feedbackButtons(article)}
          </div>
        </section>
      ) : (
        ''
      )}
      {article.shopping_deal ? (
        <button className="quiet-button" data-action="fewer-deals">
          Fewer deals
        </button>
      ) : (
        ''
      )}
    </div>
  );
}

function readerBlock(article) {
  remember(article);
  const content = readerContent(article);
  return (
    <div className="reader-block" data-reader={article.id}>
      <div className="reader-view">
        <Region data-perspective=""></Region>
        <Region
          as="p"
          className={`reader-state${article.full_text && (!article.reader_label || pilot) ? ' sr-only' : ''}`}
          data-reader-status=""
          role="status"
        >
          {content.label}
        </Region>
        <Region data-reader-content="" aria-busy={article.full_text || article.preview ? undefined : true}>
          {content.body}
        </Region>
      </div>
      {article.preview && article.resolved ? (
        <button className="action-button" data-action="continue-reader" data-id={article.id}>
          Continue reading in Openband
        </button>
      ) : (
        ''
      )}
      <Region data-reading-options="">{readerActions(article)}</Region>
    </div>
  );
}

export function readerContent(article, result) {
  if (article.full_text) {
    return {
      label: article.reader_label || `Full text from ${article.publisher}’s feed`,
      body: <div className="article-body" dangerouslySetInnerHTML={{ __html: article.body }}></div>,
    };
  }
  if (result?.status === 'ready' && typeof result.html === 'string' && result.html.trim()) {
    const labels = {
      publisher: 'Article from the publisher',
      archive: 'Article from an archived copy',
      feed: 'Article from the feed',
    };
    if (Object.hasOwn(labels, result.source)) {
      return {
        label: labels[result.source],
        body: <div className="article-body" dangerouslySetInnerHTML={{ __html: result.html }}></div>,
      };
    }
  }
  const fallbacks = {
    archive_miss: 'Full text is unavailable. The archive services found no public snapshot.',
    archive_timeout: 'Full text is unavailable. The archive lookup timed out.',
    archive_unavailable: 'Full text is unavailable. The archive service could not confirm a snapshot.',
  };
  let label = article.excerpt ? 'Excerpt' : 'Read the article at its source.';
  if (!result) label = 'Loading the full article…';
  else if (result.status === 'pending') label = 'The full article is still being prepared.';
  else if (Object.hasOwn(fallbacks, result.reason)) label = fallbacks[result.reason];
  const sourceLink =
    result && result.status !== 'pending'
      ? external(
          article.resolved ? `Read at ${article.publisher}` : 'Read at source',
          article.url,
          'continue-link',
        )
      : '';
  if (article.preview && !result) label = `Preview from ${article.publisher}`;
  const body = article.preview ? (
    <div className="article-body" dangerouslySetInnerHTML={{ __html: article.body }}></div>
  ) : (
    readerExcerpt(article)
  );
  return { label, sourceLink, body };
}

export function readerExcerpt(article) {
  return article.excerpt ? <p className="reader-excerpt">{article.excerpt}</p> : '';
}

export function readerActions(article) {
  const lookup = archiveStates.get(article.id);
  const archive =
    article.snapshot && lookup?.status !== 'found'
      ? { status: 'found', url: article.snapshot, provider: article.archive_provider }
      : (lookup ?? { status: 'idle' });
  let options = '';
  let status = '';
  if (archive.status === 'found') {
    options = external('Read archived copy', archive.url, 'action-button');
    if (archive.provider) status = `Snapshot from ${archive.provider}.`;
  } else if (article.paywalled) {
    if (archive.status === 'pending') {
      options = (
        <button className="action-button" type="button" disabled>
          Looking for a copy…
        </button>
      );
    } else if (archive.status === 'miss') {
      if (!archive.fromReader) status = 'The archive services found no public snapshot.';
    } else {
      options = (
        <button className="action-button" type="button" data-action="archive" data-id={article.id}>
          {glyph('archive')} {archive.status === 'idle' ? 'Find archived copy' : 'Retry archive lookup'}
        </button>
      );
      if (archive.status === 'timeout' && !archive.fromReader) status = 'The archive lookup timed out.';
      if (archive.status === 'unavailable' && !archive.fromReader)
        status = 'An archive service could not confirm availability.';
    }
  }
  return (
    <>
      <div className="reader-links">{options}</div>
      <div className="archive-status" role="status">
        {status}
      </div>
    </>
  );
}

function typeControl(readingSize) {
  return (
    <details className="options-menu type-control">
      <summary aria-label="Reading text size" title="Reading text size">
        Aa
      </summary>
      <fieldset className="menu-panel">
        <legend className="sr-only">Reading text size</legend>
        {Object.entries(readingSizes).map(([size, label]) => (
          <button
            key={size}
            type="button"
            data-action="reading-size"
            data-size={size}
            aria-pressed={size === readingSize}
          >
            {label}
          </button>
        ))}
      </fieldset>
    </details>
  );
}

export function ReaderLayout({ children, edition, params }) {
  if (!edition) return children;
  const personal = params.view === 'for-you';
  const currentId = Number(personal ? params.article : params.story);
  const items = editionItems(edition, personal);
  if (!items.some((item) => item.id === currentId)) return children;
  const label = personal ? 'For you' : 'Edition lineup';
  return (
    <div className="reader-layout">
      <nav className="reader-lineup" aria-label={label}>
        <div className="rail-heading">
          <span className="kicker">
            {glyph('wave')}
            {label}
          </span>
          <time dateTime={edition.day}>{formatDate(edition.day, { month: 'short', day: 'numeric' })}</time>
        </div>
        <ol>
          {items.map((item, index) => (
            <li key={item.id}>
              <a
                href={item.href}
                data-nav=""
                data-detail=""
                aria-current={item.id === currentId ? 'true' : undefined}
              >
                <span className="rail-number">{channelNumber(index)}</span>
                <span>
                  <small>{item.lead?.publisher || item.credit}</small>
                  {item.title}
                </span>
              </a>
            </li>
          ))}
        </ol>
        <label className="mobile-lineup">
          <span>{label}</span>
          <select
            id="reader-jump"
            defaultValue={items.find((item) => item.id === currentId)?.href}
            aria-label="Choose a headline"
          >
            {items.map((item, index) => (
              <option key={item.id} value={item.href}>
                {channelNumber(index)} · {item.title}
              </option>
            ))}
          </select>
        </label>
      </nav>
      {children}
    </div>
  );
}
