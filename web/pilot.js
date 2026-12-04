// Explicit, browser-local historical edition. Live sessions never use these records.
(() => {
  const stateKey = 'openband.paper-pilot.v1';
  const dates = ['2022-09-27', '2022-10-03', '2022-10-12'];
  let content;
  let memory;
  const active = () => Boolean(globalThis.OpenbandOffline) || new URLSearchParams(location.search).get('demo') === '1';

  function state() {
    try {
      const entry = JSON.parse(localStorage.getItem(stateKey));
      if (entry && typeof entry === 'object' && dates.includes(entry.day)) return entry;
    } catch { /* Reading can continue in memory if storage is unavailable. */ }
    return memory ?? {
      day: dates[0], reached: dates[0], saved: {}, ratings: {}, follows: {}, progress: {},
      decisions: {}, topics: ['Science'], fewer_deals: false,
    };
  }

  function persist(value) {
    memory = value;
    try { localStorage.setItem(stateKey, JSON.stringify(value)); } catch { /* Memory fallback. */ }
  }

  function fail(message, status = 404) {
    const error = new Error(message);
    error.status = status;
    throw error;
  }

  async function api(path, payload, signal) {
    signal?.throwIfAborted();
    if (!active()) fail('The sample edition is closed.');
    content ??= globalThis.OpenbandOffline?.content || import('./pilot-editions.js').catch(error => { content = undefined; throw error; });
    const { paper } = await content;
    signal?.throwIfAborted();
    const current = state();
    const url = new URL(path, 'https://openband.invalid/api/');
    const route = url.pathname.replace(/^\/api\//, '');
    const detail = (id, includeBody = false) => {
      const item = paper.articles.get(Number(id));
      if (!item) return fail('Article not found.');
      const { body, ...summary } = item;
      return { ...summary, ...(includeBody ? { body } : {}), saved: Boolean(current.saved[id]),
        rating: current.ratings[id] || 0, rated: Boolean(current.explicitRatings?.[id] || current.ratings[id]),
        position: current.progress[id]?.position || 0,
        reading_position: current.progress[id] || null };
    };
    const issueStory = (raw, day, index) => {
      const lead = detail(raw.articleId);
      const coverage = (raw.coverage || [{ id: lead.id }]).map(angle => ({ ...detail(angle.id), ...angle }));
      return { id: raw.id, thread_id: raw.thread_id, day, position: index + 1,
        title: raw.title || lead.title, excerpt: lead.excerpt, credit: lead.byline || lead.publisher,
        saved: Boolean(current.savedStories?.[raw.id]), image: '', topic: lead.topic, coverage, evidence: raw.evidence || [] };
    };
    const thread = (id, through = current.reached) => {
      if (!paper.threads[id]) return fail('Story thread not found.');
      const developments = dates.filter(day => day <= through)
        .flatMap(day => paper.editions[day].stories.filter(s => s.thread_id === id).map(s => ({
          story_id: s.id, day, title: paper.articles.get(s.articleId).title,
          article_id: s.articleId, publisher: paper.articles.get(s.articleId).publisher,
        }))).reverse();
      const follow = current.follows[id];
      return { id, title: paper.threads[id], following: Boolean(follow?.following),
        seen_story_id: follow?.seen || null, developments };
    };

    async function picks(day, excluded, edition = false) {
      const issue = paper.editions[day];
      if (!issue) fail('Edition not found.');
      const rankPicks = globalThis.OpenbandOffline?.rankPicks || (await import('./recommendations.js')).rankPicks;
      const omit = new Set([...excluded, ...Object.keys(current.explicitRatings || {}).map(Number)]);
      const savedLeads = new Set();
      for (const [date, edition] of Object.entries(paper.editions)) {
        for (const story of edition.stories) {
          if (current.savedStories?.[story.id]) savedLeads.add(story.articleId);
          if (date === day || current.decisions[date + '/edition']?.[story.id]) {
            omit.add(story.articleId);
            for (const source of story.coverage || []) omit.add(source.id);
          }
        }
      }
      if (issue.feature) omit.add(issue.feature.id);
      for (const [key, values] of Object.entries(current.decisions)) {
        if (key.endsWith('/for-you')) for (const id of Object.keys(values)) omit.add(Number(id));
      }
      const signals = [...paper.articles.keys()].map(id => {
        const article = detail(id);
        return { ...article, saved: article.saved || savedLeads.has(id),
          updated_at: current.signalDates?.[id] || article.reading_position?.updated_at || day };
      });
      const pool = paper.discovery.filter(id => !omit.has(id) && paper.articles.get(id).published <= day)
        .map(id => detail(id));
      return rankPicks(pool, signals, { topics: current.topics, fewerDeals: current.fewer_deals,
        now: Date.parse(day + 'T23:59:59Z'), limit: edition ? 20 : 3, edition });
    }

    if (route === 'recommendations') {
      const day = url.searchParams.get('date') || current.day;
      const issue = paper.editions[day];
      if (!issue) fail('Edition not found.');
      const sections = { edition: issue.stories, 'for-you': current.personalEditions?.[day] || [] };
      const completed = Object.entries(sections).some(([section, items]) => {
        const key = day + '/' + section;
        return items.length && items.every(item => current.decisions[key]?.[item.id] &&
          Object.hasOwn(current.decisionRatings?.[key] || {}, item.id));
      });
      if (!completed) fail('Rate the stories in your edition before getting more picks.', 409);
      const exclude = (url.searchParams.get('exclude') || '').split(',').filter(Boolean).map(Number);
      for (const article of current.personalEditions?.[day] || []) exclude.push(article.id);
      return { recommendations: await picks(day, exclude) };
    }
    if (route === 'auth/session') return { enabled: false, authenticated: false };
    if (route === 'edition') {
      const day = url.searchParams.get('date') || current.day;
      const issue = paper.editions[day];
      let edition = null;
      if (issue) {
        current.day = day;
        if (day > current.reached) current.reached = day;
        persist(current);
        const feature = issue.feature && { ...detail(issue.feature.id), reason: issue.feature.reason };
        current.personalEditions ??= {};
        if (url.searchParams.has('personal') && !current.personalEditions[day]) {
          const ranked = await picks(day, [], true);
          current.personalEditions[day] = ranked.map(({ id, reason }) => ({ id, reason }));
          if (feature && current.decisions[day + '/for-you']?.[feature.id]) current.personalEditions[day].push({ id: feature.id, reason: feature.reason });
          persist(current);
        }
        const personal = current.personalEditions[day]?.map(({id, reason}) => ({ ...detail(id), reason }));
        edition = { day, created: day, stories: issue.stories.map((s, i) => issueStory(s, day, i)),
          recommendations: personal || (feature ? [feature] : []), feature, decisions: current.decisions, ratings: current.decisionRatings || {} };
      }
      return { edition, dates: [...dates].reverse(), today: current.reached };
    }
    if (route === 'following') {
      const threads = Object.entries(current.follows).filter(([, f]) => f.following)
        .map(([id]) => thread(Number(id))).filter(t => t.developments.length)
        .map(({ developments, ...t }) => ({ ...t, latest: developments[0], unread: developments[0].story_id > (t.seen_story_id || 0) }))
        .sort((a, b) => b.latest.day.localeCompare(a.latest.day));
      const resume = Object.entries(current.progress).filter(([, p]) => p.position > 0 && p.position < 0.98)
        .sort(([, a], [, b]) => b.updated_at.localeCompare(a.updated_at)).map(([id]) => detail(id));
      return { threads, resume };
    }
    const threadAction = route.match(/^threads\/(\d+)(?:\/(follow|seen))?$/);
    if (threadAction) {
      const id = Number(threadAction[1]);
      const result = thread(id, url.searchParams.get('through') || current.reached);
      if (!threadAction[2]) return result;
      const storyId = Number(payload?.story_id);
      if (!result.developments.some(dev => dev.story_id === storyId)) fail('Development not found.');
      const saved = current.follows[id] ?? { following: false, seen: 0 };
      if (threadAction[2] === 'follow') saved.following = payload.following === true;
      saved.seen = Math.max(storyId, saved.seen);
      current.follows[id] = saved;
      persist(current);
      return thread(id);
    }
    if (route === 'decisions/import' || route === 'decisions') {
      if (route === 'decisions') {
        const [day, section] = String(payload.key).split('/');
        const issue = paper.editions[day];
        const itemId = Number(payload.id);
        const lead = section === 'edition' ? issue?.stories.find(story => story.id === itemId)?.articleId
          : section === 'for-you' && (current.personalEditions?.[day]?.some(item => item.id === itemId) || issue?.feature?.id === itemId) ? itemId : null;
        if (!lead) fail('Story not found in this edition.');
        if (!['Read', 'Passed', 'Saved', ''].includes(payload.value)) fail('Invalid decision.', 400);
        const decisions = current.decisionRatings ??= {};
        const ratings = decisions[payload.key] ??= {};
        if (payload.value) {
          if (![-1, 0, 1].includes(payload.rating)) fail('Choose a rating first.', 400);
          ratings[itemId] = payload.rating;
          current.ratings[lead] = payload.rating;
          (current.explicitRatings ??= {})[lead] = true;
          (current.signalDates ??= {})[lead] = day;
        } else {
          if (Object.hasOwn(ratings, itemId)) {
            delete current.ratings[lead];
            if (current.explicitRatings) delete current.explicitRatings[lead];
          }
          delete ratings[itemId];
        }
      }
      const changes = route === 'decisions' ? { [payload.key]: { [payload.id]: payload.value } } : payload.decisions;
      for (const [key, values] of Object.entries(changes || {})) {
        if (!/^2022-(09-27|10-03|10-12)\/(edition|for-you)$/.test(key)) continue;
        const log = current.decisions[key] ??= {};
        for (const [id, value] of Object.entries(values || {})) {
          if (!/^\d+$/.test(id) || (route.endsWith('import') && Object.hasOwn(log, id))) continue;
          if (['Read', 'Saved', 'Passed'].includes(value)) log[id] = value;
          else delete log[id];
        }
      }
      persist(current);
      return { decisions: current.decisions };
    }
    const articleAction = route.match(/^articles\/(\d+)(?:\/(reader|progress|save|feedback))?$/);
    if (articleAction) {
      const [, id, action] = articleAction;
      const item = detail(id, true);
      if (Number(id) === 203 && (!action || action === 'reader')) item.body = await paper.literarySelection();
      if (!action) return item;
      if (action === 'reader') return { status: 'ready', source: 'feed', html: item.body };
      if (action === 'save') { current.saved[id] = Boolean(payload.value); persist(current); return { saved: current.saved[id] }; }
      if (action === 'feedback') {
        if (![-1, 0, 1].includes(payload.value)) fail('Invalid rating.', 400);
        current.ratings[id] = payload.value;
        current.explicitRatings ??= {};
        if (payload.explicit || payload.value) current.explicitRatings[id] = true;
        else delete current.explicitRatings[id];
        (current.signalDates ??= {})[id] = current.day;
        persist(current);
        return { rating: payload.value };
      }
      if (action === 'progress') {
        if (Number.isFinite(payload?.position) && payload.position >= 0 && payload.position <= 1 &&
            Number.isFinite(Date.parse(payload.updated_at)) &&
            !(Date.parse(current.progress[id]?.updated_at) > Date.parse(payload.updated_at))) {
          current.progress[id] = { position: payload.position, paragraph: payload.paragraph ?? null,
            offset: payload.offset ?? null, updated_at: payload.updated_at };
          persist(current);
        }
        return { ok: true };
      }
    }
    const bookmark = route.match(/^stories\/(\d+)\/save$/);
    if (bookmark) {
      current.savedStories ??= {};
      current.savedStories[bookmark[1]] = payload.value;
      persist(current);
      return { saved: payload.value };
    }
    if (route === 'saved') {
      const articles = Object.keys(current.saved).filter(id => current.saved[id]).map(id => detail(id));
      if (url.searchParams.get('stories') !== '1') return articles;
      const stories = dates.flatMap(day => paper.editions[day].stories
        .filter(raw => current.savedStories?.[raw.id])
        .map(raw => ({ ...issueStory(raw, day, 0), kind: 'story' })));
      return [...stories, ...articles];
    }
    if (route === 'refresh') {
      if (payload !== undefined) fail('These are published sample editions. Choose a different date to explore another issue.', 409);
      return { status: 'idle' };
    }
    if (route === 'preferences') return { topics: [...new Set([...paper.articles.values()].map(article => article.topic))].sort(), following: current.topics,
      feeds: [], paywalls: [], fewer_deals: current.fewer_deals };
    if (route === 'preferences/deals') {
      current.fewer_deals = Boolean(payload.fewer); persist(current); return { fewer: current.fewer_deals };
    }
    if (route === 'topics') {
      current.topics = current.topics.filter(topic => topic !== payload.topic);
      if (payload.follow) current.topics.push(payload.topic);
      persist(current);
      return { ok: true };
    }
    if (/^(feeds|paywalls)(\/|$)/.test(route)) fail('Live source settings are available when you sign in. The sample editions are already published.', 409);
    return fail('Page not found in the sample edition.');
  }
  globalThis.OpenbandPilot = { active, api };
})();
