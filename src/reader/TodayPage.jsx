import React from 'react';
import { pilot, remember, plural, formatDate, locationFor, articlePath } from './model.js';
import {
  glyph,
  link,
  empty,
  bookmark,
  cardReaction,
  printForTopic,
  topicTag,
  storyBookmark,
  channelNumber,
  dateBar,
} from './controls.jsx';
import { Region } from './render.jsx';

export function TodayPage({ data, dial, decisions }) {
  const { edition } = data;
  const { day, items, key, ratings } = dial;
  const remaining = items.filter((item) => !decisions[key]?.[item.id] || !Object.hasOwn(ratings, item.id));
  const handled = items.length - remaining.length;
  const header = (
    <>
      <header className="issue-header paper-header">
        <div>
          <div className="kicker">
            <span className="signal-bars" aria-hidden="true"></span>
            {pilot ? 'Sample edition' : 'Morning edition'}
          </div>
          <h1>
            The Daily <em>Dial.</em>
          </h1>
        </div>
        <div className="issue-tools">
          {dateBar(data, day)}
          <span>
            {items.length && handled === items.length ? 'You’re caught up · ' : ''}
            {plural(items.length, 'story', 'stories')}
            {edition?.feature ? ' · optional long read' : ''}
          </span>
          {items.length ? <span>{items.length - handled} remaining</span> : ''}
          {handled && handled < items.length
            ? link('Continue briefing', remaining[0].href, 'action-button', true)
            : ''}
        </div>
      </header>
      <div className="edition-progress" id="edition-progress" role="status" hidden></div>
    </>
  );
  if (!edition)
    return (
      <>
        {header}
        {empty(
          'Off the air',
          day === data.today
            ? 'Refresh your feeds to publish today’s edition.'
            : 'Choose another date to browse a published edition.',
          day === data.today ? (
            <button type="button" className="primary" data-action="refresh">
              Refresh feeds
            </button>
          ) : (
            ''
          ),
        )}
      </>
    );
  const after = (
    <div className="paper-after">
      {featureSection(edition.feature, day)}
      <Region data-updates=""></Region>
    </div>
  );
  if (!items.length && edition.feature)
    return (
      <>
        <>
          {header}
          {empty('A quiet morning', 'Today’s feature is ready below.')}
        </>
        {after}
      </>
    );
  if (!items.length)
    return (
      <>
        <>
          {header}
          {empty('No stories in this edition', 'Choose another edition from the date menu.')}
        </>
        {after}
      </>
    );
  const finished = handled === items.length;
  const briefs = items.slice(1);
  return (
    <>
      {header}
      <>
        <div className={`paper-grid${briefs.length ? '' : ' single-lead'}`}>
          <section className="paper-lead receiver" aria-label="Featured story">
            <div id="tuned-story" className="tuned-story">
              {tunedStory(dial, decisions)}
            </div>
          </section>
          {briefs.length ? (
            <section className="paper-briefs lineup" aria-label="Other stories">
              <header className="lineup-heading">
                <h2>The briefing</h2>
                <small className="headline-keys">← → to browse · Enter to read</small>
              </header>
              <details className="briefing-tools">
                <summary>Browse headlines</summary>
                <label>
                  Jump to a story{' '}
                  <select id="reader-jump">
                    <option value="">Choose a headline</option>
                    {items.map((item) => (
                      <option key={item.id} value={item.href}>
                        {item.title}
                      </option>
                    ))}
                  </select>
                </label>
              </details>
              {briefs.map((item, i) => lineupRow(item, i + 1, dial, decisions))}
            </section>
          ) : (
            ''
          )}
        </div>
        <section className="paper-end" aria-label="Edition progress">
          <div>
            <strong>
              {finished
                ? 'You’re caught up for ' + formatDate(day, { weekday: 'long' }) + '.'
                : 'End of the briefing'}
            </strong>
            <span>
              {handled} of {items.length} covered
            </span>
          </div>
          {!finished
            ? link(
                <>
                  {'Continue briefing '}
                  {glyph('next')}
                </>,
                remaining[0].href,
                'action-button',
                true,
              )
            : ''}
          {finished ? link('Get my picks', locationFor({ page: 'picks', date: day }), 'primary', true) : ''}
        </section>
        {after}
      </>
    </>
  );
}

function tunedStory(dial, decisions) {
  const { items, personal } = dial;
  const item = items[0];
  const art = Object.hasOwn(printForTopic, item.topic) ? printForTopic[item.topic] : 'receiver';
  const publisher = item.credit || item.lead?.publisher;
  const decision = decisions[dial.key]?.[item.id];

  return (
    <>
      <div className={`cover-art cover-${art}`} aria-hidden="true"></div>
      <div className="tuned-copy">
        <div className="tuned-meta">
          <span className="on-air">
            {glyph('wave')} {personal ? 'Personal pick' : 'The lead'}
          </span>
          {topicTag(item.topic)}
        </div>
        <h2>{link(item.title, item.href, '', true, 'tuned-title')}</h2>
        {item.excerpt && item.excerpt !== item.title ? <p className="tuned-excerpt">{item.excerpt}</p> : ''}
        {item.reason ? <p className="reason">{item.reason}</p> : ''}
        <div className="tuned-source">
          {publisher}
          {item.multi ? ` · ${plural(item.sourceCount, 'reference')}` : ''}
          {decision ? ` · ${decision === 'Passed' ? 'Covered' : decision}` : ''}
        </div>
        <div className="tuned-actions">
          {item.coverageHref ? link('Story background', item.coverageHref, 'subtle-link', true) : ''}
          {storyBookmark(item)}
          {cardReaction(decision, dial.ratings[item.id], item.id)}
        </div>
      </div>
    </>
  );
}

function lineupRow(item, index, dial, decisions) {
  const opened = dial.opened.has(String(item.id));
  const decision = decisions[dial.key]?.[item.id];
  return (
    <article key={item.id} className="lineup-row" data-lineup={index}>
      <span className="lineup-number" aria-hidden="true">
        {channelNumber(index)}
      </span>
      <div className="lineup-story">
        <div className="lineup-meta">
          {topicTag(item.topic)}
          <span className="meta-sep">/</span>
          <span>{item.lead?.publisher || item.credit}</span>
          {decision || opened ? (
            <span className="opened">{decision === 'Passed' ? 'Covered' : decision || 'Opened'}</span>
          ) : (
            ''
          )}
        </div>
        <h3>{link(item.title, item.href, '', true, `lineup-${item.id}`)}</h3>
        {!dial.personal && item.excerpt && item.excerpt !== item.title ? (
          <p className="brief-excerpt">{item.excerpt}</p>
        ) : (
          ''
        )}
        {item.reason ? <p className="reason">{item.reason}</p> : ''}
      </div>
      <div className="lineup-actions">
        {item.coverageHref
          ? link(
              <>
                <>{glyph('layers')} </>
                {plural(item.sourceCount, 'reference')}
              </>,
              item.coverageHref,
              'source-count',
              true,
            )
          : ''}
        {storyBookmark(item)}
        {cardReaction(decision, dial.ratings[item.id], item.id)}
      </div>
    </article>
  );
}

function featureSection(feature, day) {
  if (!feature) return '';
  remember(feature);
  const href = articlePath(feature, { date: day, view: 'feature' });
  const art = Object.hasOwn(printForTopic, feature.topic) ? printForTopic[feature.topic] : 'stage';
  return (
    <section className="paper-feature" aria-labelledby="feature-title">
      <div className={`feature-art cover-art cover-${art}`} aria-hidden="true"></div>
      <div className="feature-copy">
        <div className="eyebrow">Optional long read</div>
        <h2 id="feature-title">{link(feature.title, href, '', true)}</h2>
        {feature.reason ? <p>{feature.reason}</p> : ''}
        <div className="feature-meta">
          {[
            feature.author || feature.byline,
            feature.publisher,
            feature.minutes && `${feature.minutes} min read`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </div>
        <div className="tuned-actions">
          {link(
            <>
              {'Read the feature '}
              {glyph('next')}
            </>,
            href,
            'action-button',
            true,
          )}
          {bookmark(feature)}
        </div>
      </div>
    </section>
  );
}
