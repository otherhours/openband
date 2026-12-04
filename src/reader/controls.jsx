import React from 'react';
import { pilot, httpURL, shortDate, formatDate } from './model.js';

const icons = {
  wave: <path d="M3 10v4m4-8v12m5-16v20m5-16v12m4-8v4" />,
  dial: <path d="M3 17a9 9 0 0 1 18 0M12 15l4-6M4 20h16" />,
  book: <path d="M3 4c3-1 6 0 9 2 3-2 6-3 9-2v14c-3-1-6 0-9 2-3-2-6-3-9-2zM12 6v14" />,
  layers: <path d="m3 9 9-5 9 5-9 5zM4 13l8 4 8-4M4 17l8 4 8-4" />,
  shuffle: (
    <path d="M3 6h2c5 0 8 12 13 12h3m-4-4 4 4-4 4M3 18h2c2 0 4-2 5-4m4-5c1-2 3-3 5-3h2m-4-4 4 4-4 4" />
  ),
  sliders: (
    <>
      <path d="M4 6h6m6 0h4M4 12h11m4 0h1M4 18h2m6 0h8" />
      <circle cx="13" cy="6" r="2.5" />
      <circle cx="17" cy="12" r="2.5" />
      <circle cx="9" cy="18" r="2.5" />
    </>
  ),
  spark: <path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z" />,
  left: <path d="m12 5-7 7 7 7M5 12h14" />,
  previous: <path d="m15 18-6-6 6-6" />,
  next: <path d="m9 18 6-6-6-6" />,
  downChevron: <path d="m6 9 6 6 6-6" />,
  external: (
    <>
      <path d="M13 5h6v6m0-6-9 9" />
      <path d="M19 13v4a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4" />
    </>
  ),
  bookmark: <path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1Z" />,
  refresh: <path d="M20 4v5h-5m5 0a8 8 0 0 0-13.5-2M4 20v-5h5m-5 0a8 8 0 0 0 13.5 2" />,
  up: <path d="M7 10v9H4v-9h3Zm0 1 4-7h1a2 2 0 0 1 2 2v3h4a2 2 0 0 1 2 2.5l-1.2 6A2 2 0 0 1 17 19H7" />,
  down: <path d="M7 14V5H4v9h3Zm0-1 4 7h1a2 2 0 0 0 2-2v-3h4a2 2 0 0 0 2-2.5l-1.2-6A2 2 0 0 0 17 5H7" />,
  archive: <path d="M4 5h16v4H4zm1 4v10h14V9m-9 4h4" />,
  calendar: (
    <path d="M5 6h14a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Zm-1 4h16M8 4v4m8-4v4" />
  ),
  signOut: <path d="M10 17l5-5-5-5m5 5H3m9-8h7a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-7" />,
};

export const glyph = (name) => (
  <svg
    viewBox="0 0 24 24"
    width="18"
    height="18"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.55"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {icons[name]}
  </svg>
);

export function link(label, href, className = '', details = false, id = '') {
  return (
    <a
      href={href}
      data-nav=""
      data-detail={details ? '' : undefined}
      id={id || undefined}
      className={className}
    >
      {label}
    </a>
  );
}

export function external(label, url, className = '') {
  const target = httpURL(url);
  return target ? (
    <a className={className} href={target.href} target="_blank" rel="noopener noreferrer">
      {label}
      {glyph('external')}
    </a>
  ) : (
    ''
  );
}

export function empty(message, description, action = '') {
  return (
    <div className="empty">
      <h2>{message}</h2>
      <p>{description}</p>
      {action}
    </div>
  );
}

export function backLink(target, label) {
  return (
    <a className="back-link" href={target} data-nav="" data-back="">
      {glyph('left')}
      {label}
    </a>
  );
}

function control(kind, article, label, icon, pressed) {
  return (
    <button
      type="button"
      className="icon-button"
      data-action={kind}
      data-id={article.id}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
    >
      {glyph(icon)}
    </button>
  );
}

export function feedbackButtons(article) {
  return (
    <>
      {control('like', article, 'Show me more like this', 'up', article.rating === 1)}
      {control('dislike', article, 'Show me less like this', 'down', article.rating === -1)}
    </>
  );
}

export function bookmark(article) {
  return (
    <div className="article-controls" data-controls="">
      {control(
        'save',
        article,
        article.saved ? 'Remove saved article' : 'Save article',
        'bookmark',
        article.saved,
      )}
    </div>
  );
}

export function storyReaction(label, value, next = '', extraId = '', selected) {
  const action = extraId ? 'rate-pick' : 'decide';
  return (
    <fieldset className="story-reaction">
      <legend>{label}</legend>
      <div className="reaction-options">
        {[
          ['Like', 1],
          ['Neutral', 0],
          ['Dislike', -1],
        ].map(([text, rating]) => (
          <button
            key={rating}
            type="button"
            className="action-button"
            data-action={action}
            data-id={extraId}
            data-value={value}
            data-rating={rating}
            aria-pressed={selected === rating}
            data-next={next}
          >
            {text}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function cardReaction(value, rating, id) {
  const label = rating === 1 ? 'Liked' : rating === -1 ? 'Disliked' : rating === 0 ? 'Neutral' : 'Rate story';
  return (
    <details className="skip-story">
      <summary className="quiet-button" id={`rate-story-${id}`}>
        {label}
      </summary>
      {storyReaction('How was this story?', value || 'Passed', '', '', rating)}
      {value ? (
        <button type="button" className="quiet-button" data-action="decide" data-value="">
          Undo
        </button>
      ) : (
        ''
      )}
    </details>
  );
}

export const printForTopic = {
  World: 'world',
  'U.S.': 'metro',
  Politics: 'metro',
  Business: 'world',
  Technology: 'receiver',
  Science: 'space',
  Climate: 'field',
  Culture: 'stage',
  Sports: 'field',
};

export function topicTag(topic) {
  const print = Object.hasOwn(printForTopic, topic) ? printForTopic[topic] : 'receiver';
  return (
    <span className={`topic-tag tone-${print}`}>
      <i aria-hidden="true"></i>
      {topic}
    </span>
  );
}

export function storyBookmark(item) {
  if (!item.multi) return item.lead ? bookmark(item.lead) : '';
  const label = item.saved ? 'Remove saved story' : 'Save story';
  return (
    <button
      className="icon-button"
      data-action="save-story"
      data-id={item.id}
      aria-pressed={Boolean(item.saved)}
      aria-label={label}
      title={label}
    >
      {glyph('bookmark')}
    </button>
  );
}

export const channelNumber = (position) => String(position + 1).padStart(2, '0');

export function dateBar(data, day) {
  const dates = Array.from(new Set([data.today, ...data.dates, day]))
    .sort()
    .reverse();
  return (
    <div className="edition-controls">
      <label className="date-select">
        {glyph('calendar')}
        <span>{formatDate(day, { weekday: 'short', month: 'short', day: 'numeric' })}</span>
        {glyph('downChevron')}
        <select id="edition-select" defaultValue={day} aria-label="Browse editions">
          {dates.map((value) => (
            <option key={value} value={value}>
              {shortDate(value)}
            </option>
          ))}
        </select>
      </label>
      {pilot ? (
        ''
      ) : (
        <details className="options-menu">
          <summary aria-label="Edition options" title="Edition options">
            •••
          </summary>
          <div className="menu-panel">
            <button type="button" data-action="refresh" className="quiet-button">
              {glyph('refresh')} Refresh feeds
            </button>
          </div>
        </details>
      )}
    </div>
  );
}
