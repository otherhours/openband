import React from 'react';
import { httpURL } from './model.js';
import { glyph } from './controls.jsx';

export function SourcesPage({ settings }) {
  const { feeds, topics, following, paywalls } = settings;
  return (
    <div className="management-page">
      <header className="management-header">
        <div className="kicker">{glyph('sliders')} Sources &amp; interests</div>
        <h1>
          Signal <em>room.</em>
        </h1>
        <p>Choose the feeds and topics that shape your personal edition.</p>
      </header>
      <section className="preferences-section" aria-labelledby="follow-topics">
        <label className="switch-label">
          <input type="checkbox" id="fewer-deals" defaultChecked={settings.fewer_deals} /> Fewer shopping
          deals in For You
        </label>
        <h2 id="follow-topics">Follow topics</h2>
        <div className="topic-list">
          {topics.map((topic) => (
            <button
              key={topic}
              className="topic-chip"
              type="button"
              aria-pressed={following.includes(topic)}
              data-action="topic"
              data-topic={topic}
            >
              {topic}
            </button>
          ))}
        </div>
      </section>
      <section className="preferences-section" aria-labelledby="feed-heading">
        <h2 id="feed-heading">
          Feed directory <span className="lineup-total">{feeds.length}</span>
        </h2>
        <form id="add-feed" className="settings-form">
          <label className="grow">
            RSS or Atom URL
            <input name="url" type="url" placeholder="https://publisher.com/feed" required />
          </label>
          <label>
            Topic
            <select name="topic">
              {topics.map((topic) => (
                <option key={topic}>{topic}</option>
              ))}
            </select>
          </label>
          <button className="primary" type="submit">
            Add feed
          </button>
        </form>
        <div className="feeds-list">
          {feeds.map((feed) => (
            <div key={feed.id} className="feed-row">
              <div className="feed-name">
                <strong>{feed.name}</strong>
                <span>
                  {feed.topic}
                  <span className="middle-dot">·</span>
                  {httpURL(feed.url)?.hostname ?? 'Invalid feed URL'}
                </span>
                {feed.last_error ? <small className="feed-error">{feed.last_error}</small> : ''}
              </div>
              <label className="switch-label">
                <input
                  type="checkbox"
                  data-feed={feed.id}
                  data-field="following"
                  aria-label={`Prefer ${feed.name} in For You`}
                  defaultChecked={feed.following}
                />{' '}
                Prefer in For You
              </label>
              <label className="switch-label">
                <input
                  type="checkbox"
                  data-feed={feed.id}
                  data-field="enabled"
                  aria-label={`Use ${feed.name} in editions`}
                  defaultChecked={feed.enabled}
                />{' '}
                Use in editions
              </label>
            </div>
          ))}
        </div>
      </section>
      <section className="preferences-section" aria-labelledby="archive-publishers">
        <h2 id="archive-publishers">Archive lookup publishers</h2>
        <p className="quiet">Check for public snapshots when opening articles on these domains.</p>
        <form id="add-paywall" className="settings-form">
          <label className="grow">
            Publisher domain
            <input name="domain" placeholder="example.com" required />
          </label>
          <button className="primary" type="submit">
            Add domain
          </button>
        </form>
        <ul className="domain-list">
          {paywalls.map((domain) => (
            <li key={domain}>
              {domain}
              <button
                type="button"
                data-action="remove-domain"
                data-domain={domain}
                aria-label={`Remove ${domain}`}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
