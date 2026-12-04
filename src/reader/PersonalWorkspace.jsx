import React from 'react';
import { locationFor, astronomyPicture } from './model.js';
import { glyph, link, dateBar } from './controls.jsx';

export function PersonalWorkspace({ data, queue, selected, children }) {
  const { day, items, read, unread } = queue;
  const row = (item) => (
    <a
      key={item.id}
      className="queue-story"
      href={item.href}
      data-nav=""
      aria-current={selected?.id === item.id ? 'page' : undefined}
    >
      <strong>{queueTitle(item)}</strong>
      <small>{item.lead.publisher}</small>
    </a>
  );
  const position = items.indexOf(selected);
  const next = [...items.slice(position + 1), ...items.slice(0, position)].find((item) =>
    unread.includes(item),
  );
  return (
    <div className="personal-workspace">
      <nav className="personal-queue" aria-label="Reading queue">
        <header>
          <h2>For you</h2>
          <span>{unread.length} left</span>
        </header>
        {dateBar(data, day)}
        <div className="queue-list">
          {unread.map(row)}
          {read.length ? (
            <details open={read.includes(selected)}>
              <summary>
                Read this edition <span>{read.length}</span>
              </summary>
              {read.map(row)}
            </details>
          ) : (
            ''
          )}
        </div>
      </nav>
      <section className="queue-reader" aria-label="Reader">
        {selected ? (
          <div className="queue-toolbar">
            <span>
              {glyph('book')} {/^Discovery\b/i.test(selected.reason || '') ? selected.reason : 'Reading'}
            </span>
            {next
              ? link(
                  <>
                    {'Next unread '}
                    {glyph('next')}
                  </>,
                  next.href,
                  'queue-next',
                )
              : ''}
          </div>
        ) : (
          ''
        )}
        {children || (
          <div className="queue-finished">
            {items.length ? <div className="cover-art cover-receiver" aria-hidden="true"></div> : ''}
            <h1>{items.length ? 'You’re caught up.' : 'Your queue is empty.'}</h1>
            <p>
              {items.length
                ? 'Revisit a story in your reading queue.'
                : 'Choose another edition or follow sources to fill your queue.'}
            </p>
            {link('Sources & interests', locationFor({ page: 'sources' }), 'action-button')}
          </div>
        )}
      </section>
    </div>
  );
}

function queueTitle(item) {
  return astronomyPicture(item.lead)
    ? item.title.replace(/^APOD:\s*(?:\d{4} [A-Za-z]+ \d{1,2} [–—-]\s*)?/i, '')
    : item.title;
}
