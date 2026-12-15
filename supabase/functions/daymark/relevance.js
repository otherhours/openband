// Public reader only. No remote inference, article bodies or political labels.
const words = text => String(text ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const contains = (text, phrase) => (' ' + text + ' ').includes(' ' + phrase + ' ');
const cues = {
  'business implications': /\b(business (?:model|lessons?|implications|strategy|decisions?)|profit(?:s|ability)?|sales|earnings|margins?|revenue|cash flow|distribution costs?|pricing strategy|supply chain|bankruptcy|economics of)\b/,
  'business failures': /\b(bankruptcy|bankrupt|insolvency|business failure|companies fail|company failed|went bust|shuts down|collapse of|downfall of)\b/,
  'practical advice': /\b(how to|guide to|what you (?:can|should|need)|deadline|eligibility|recall|affects you|what changes for)\b/,
  'analysis': /\b(why|explained|explainer|how|analysis|lessons?|investigative report|research|evidence|economics of)\b/,
  'long reads': /\b(history of|investigative report|deep dive|oral history|retrospective|long read|profile of)\b/,
  'major developments': /\b(signed into law|takes effect|court rules|announces recall|approves|declares emergency|files for bankruptcy|final verdict|resigns|ceasefire agreed|wins election)\b/,
};
const aliases = new Map([
  ['why companies fail', 'business failures'], ['influencer controversies', 'influencer drama'],
  ['business lesson', 'business implications'], ['business lessons', 'business implications'], ['business analysis', 'business implications'],
  ['the business implications', 'business implications'], ['major updates', 'major developments'],
  ['practical information', 'practical advice'], ['explainers', 'analysis'],
]);

function target(value) {
  const match = /^(publisher|creator|topic|category|entity)\s+(.+)$/i.exec(value);
  const scope = match?.[1].toLowerCase() || 'subject';
  const raw = (match?.[2] || value).trim();
  const phrase = words(raw);
  if (!phrase || /^(?:publisher|creator|topic|category|entity|unless|except|if)$/i.test(raw)) return null;
  return { scope, phrase: scope === 'subject' ? aliases.get(phrase) || phrase : phrase, raw };
}

// Parse one bounded sentence at a time. Never execute a reader-supplied regex.
export function parseRule(input) {
  if (typeof input !== 'string' || input.length > 180 || /[\r\n;]/.test(input)) return null;
  const text = input.trim().replace(/[.!]$/, '').replace(/\s+/g, ' ').replaceAll('’', "'");
  const duration = /^(?:hide|skip|avoid) videos (?:over|longer than) (\d{1,3}) (?:minutes?|mins?)$/i.exec(text);
  if (duration && Number(duration[1])) return { action: 'duration', minutes: Number(duration[1]), label: 'Hide videos over ' + Number(duration[1]) + ' min when duration is known' };
  if (/^(hide|skip|avoid) videos (over|longer than)\b/i.test(text)) return null;
  const major = /^only (?:show(?: me)? )?major (?:developments|updates)(?: (?:about|in|on|for) (.+))?$/i.exec(text);
  if (major) {
    const subject = major[1] ? target(major[1]) : null;
    if (major[1] && !subject) return null;
    return { action: 'major', subject, label: 'Major developments only · ' + (major[1] || 'everything') };
  }
  const condition = /^only (?:show(?: me)? )?(.+?) (?:if|when) (?:there (?:is|are) |it (?:has|covers) )?(?:a |an )?(.+)$/i.exec(text);
  const command = /^(hide|skip|avoid|mute|i don't care about|show less of|prefer|prioritize|show more of|i care about|i like understanding|i like|i live in|i use|i work in|i'm learning|follow|headlines only for) (.+)$/i.exec(text);
  if (!command && !condition) return null;
  const verb = command?.[1].toLowerCase();
  const action = condition || ['hide', 'skip', 'avoid', 'mute', "i don't care about"].includes(verb) ? 'hide'
    : verb === 'show less of' ? 'less' : verb === 'headlines only for' ? 'brief' : verb === 'follow' ? 'follow' : 'prefer';
  const parts = condition ? condition.slice(1) : command[2].split(/ (?:unless|except for) /i);
  if (parts.length > 2 || (parts.length > 1 && action !== 'hide') ||
      parts.some(p => /\b(unless|except|if|when)\b/i.test(p))) return null;
  const subject = target(parts[0]);
  const exception = parts[1] && target(parts[1].replace(/^(?:there(?:'s| is) |it (?:has|covers) )?(?:a |an )?(?:meaningful )?/i, ''));
  if (!subject || (parts[1] && !exception)) return null;
  const label = { hide: 'Hide', prefer: 'Prioritize', less: 'Lower priority', brief: 'Headline only', follow: 'Monitor' }[action];
  return { action, subject, exception, label: label + ' · ' + parts[0] + (exception ? ' unless ' + exception.raw : '') };
}

export function validRules(rules) {
  return Array.isArray(rules) && rules.length <= 64 && rules.every(rule => !!parseRule(rule));
}

function features(item) {
  const titles = [...new Set([item.title, ...(item.articles || []).map(a => a.title)].map(words))];
  const has = regex => titles.some(text => regex.test(text));
  const values = Object.fromEntries(Object.entries(cues).map(([name, regex]) => [name, has(regex)]));
  const controversy = /\b(feuds?|scandals?|drama|backlash|controvers(?:y|ies)|breakup|claps back|beef|apology|exposed)\b/;
  values['influencer drama'] = has(/\b(influencers?|youtubers?|streamers?|tiktokers?|creators?)\b/) && has(controversy);
  values['celebrity drama'] = has(/\b(celebrit(?:y|ies)|actors?|singers?|rappers?|hollywood|pop star)\b/) && has(controversy);
  // Outlet breadth is a proxy for prominence, never for independent evidence.
  values['major developments'] ||= item.outlet_count >= 5;
  function matches(test) {
    if (!test) return true;
    const { scope, phrase } = test;
    if (scope === 'publisher') return !item.channel_id && phrase === words(item.title_source || item.source);
    if (scope === 'creator') return !!item.channel_id && phrase === words(item.source);
    if (scope === 'topic' || scope === 'category') return phrase === words(item.topic);
    if (scope === 'subject' && Object.hasOwn(values, phrase)) return values[phrase];
    return (scope === 'subject' && words(item.topic) === phrase) || titles.some(t => contains(t, phrase));
  }
  return { matches, values };
}

// Feedback about one upload transfers only to videos on the same topic from
// that creator. Never promote a channel just because somebody played a video.
function videoFeedback(signals, now) {
  const weights = new Map();
  for (const signal of signals) {
    const rating = signal.worth || signal.rating;
    if (!rating || !String(signal.id).startsWith('video_') || signal.intent === 'skip' || signal.intent === 'curious') continue;
    const key = signal.topic + ':' + signal.publisher;
    const days = Math.max(0, (now - Date.parse(signal.updated_at)) / 86400000);
    weights.set(key, (weights.get(key) || 0) + rating * 0.5 ** (days / 30));
  }
  return weights;
}

export function evaluator(profile, now = Date.now()) {
  const rules = (profile.rules || []).map(parseRule).filter(Boolean);
  const signals = new Map((profile.signals || []).map(s => [s.id, s]));
  const muted = new Set(profile.muted || []);
  const byCreator = videoFeedback(signals.values(), now);
  return (item, update) => {
    const signal = signals.get(item.id);
    const { values, matches } = features(item);
    const video = Boolean(item.channel_id);
    const seconds = video && item.duration_seconds > 0 ? item.duration_seconds : null;
    const dimensions = {
      relevance: (profile.topics || []).includes(item.topic) || !video && (profile.publishers || []).includes(item.title_source || item.source),
      practical: values['practical advice'], intellectual: values.analysis || values['business implications'],
      significant: values['major developments'], novel: !!update || !signal?.opened && !signal?.compared,
      lasting: values['long reads'], curious: signal?.intent === 'curious', seconds,
    };
    const excluded = reason => ({ excluded: true, reason, dimensions, depth: 'Skip' });
    if (muted.has(item.topic)) return excluded('Muted topic · ' + item.topic);
    if (signal?.rating === -1) return excluded('You chose less like this');
    if (signal?.intent === 'skip') return excluded('You said this doesn’t matter');
    if (signal?.worth === -1) return excluded('You said this wasn’t worth your time');
    let priority = 0, headline = false, monitor = false;
    const reasons = [];
    for (const rule of rules) {
      if (rule.action === 'duration') {
        if (seconds > rule.minutes * 60) return excluded(rule.label);
        continue;
      }
      if (!matches(rule.subject)) continue;
      if (rule.action === 'major') {
        if (!dimensions.significant) return excluded(rule.label);
      } else if (rule.action === 'hide') {
        if (!rule.exception || !matches(rule.exception)) return excluded(rule.label);
        reasons.push('Exception · ' + rule.exception.raw);
        continue;
      } else if (rule.action === 'brief') {
        headline = true;
      } else if (rule.action === 'less') {
        priority = -1;
      } else {
        if (priority >= 0) priority = 1;
        monitor ||= rule.action === 'follow';
        dimensions.relevance = true;
      }
      reasons.push(rule.label);
    }
    if (signal?.intent === 'matters' || update) {
      priority = 2;
      dimensions.relevance = true;
      reasons.unshift(update ? 'Possible update to a story you’re monitoring' : 'You marked this as important');
    }
    if (video && !priority && dimensions.relevance) {
      priority = 1;
      reasons.push('You follow ' + item.topic);
    }
    if (video && !priority && !dimensions.curious) {
      const weight = byCreator.get(item.topic + ':' + item.source) || 0;
      if (Math.abs(weight) >= 0.25) {
        priority = Math.sign(weight) * 0.5;
        reasons.push((weight > 0 ? 'Higher' : 'Lower') + ' from your feedback on ' + item.source);
      }
    }
    if (dimensions.curious) reasons.push('Just curious · no interest learned');
    const depth = headline || dimensions.curious || priority < 0 ? (video ? 'Title only' : 'Headline only')
      : monitor || update ? 'Monitor'
      : video ? seconds >= 1200 && !dimensions.relevance ? 'Long watch' : 'Watch'
      : dimensions.lasting || dimensions.intellectual && dimensions.relevance ? 'Explore in depth'
      : dimensions.practical || dimensions.relevance || !item.articles ? 'Read'
      : dimensions.significant ? 'Compare coverage' : 'Brief';
    const value = Number(dimensions.practical) * 0.22 + Number(dimensions.intellectual) * 0.18 +
      Number(dimensions.lasting) * 0.12 + Number(dimensions.significant) * 0.25;
    return { dimensions, depth, priority, value, reason: reasons.join(' · ') };
  };
}
