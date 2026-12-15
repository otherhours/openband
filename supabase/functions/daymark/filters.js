// Filter membership only. No scores, history weights or inferred interests.
import catalog from './subjects.json' with { type: 'json' };

export const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const phrase = word => ' ' + normalize(word) + ' ';
// Detection keywords can imply a broader topic. Only true aliases work
// in reverse. A person who hides Wimbledon can still read about other tennis.
const names = new Map(Object.keys(catalog).map(name => [normalize(name), name]));
for (const [name, aliases] of Object.entries({
  'Prime Energy': ['Prime Hydration', 'Prime drink', 'Prime drinks'],
  KSI: ['Olajide Olatunji'], MrBeast: ['Mr Beast', 'Jimmy Donaldson'],
  'Artificial intelligence': ['AI'], Cryptocurrency: ['crypto'],
  'United States': ['USA', 'United States of America'], 'United Kingdom': ['Britain', 'Great Britain'],
  'Energy drinks': ['energy drink'], 'Reaction videos': ['reaction video'],
  Interviews: ['interview'], Podcasts: ['podcast'], Documentaries: ['documentary'],
})) for (const alias of aliases) names.set(normalize(alias), name);
const terms = Object.entries(catalog).map(([name, aliases]) => {
  const forms = [name, ...aliases];
  return [name, forms.map(phrase)];
});
const parents = {
  Culture: ['Entertainment', 'Sports'],
  Entertainment: ['Celebrity gossip', 'Influencer drama', 'Awards ceremonies'],
  Sports: ['Soccer', 'Football', 'Baseball', 'Basketball', 'Hockey', 'Tennis', 'Motorsport'],
  Technology: ['Artificial intelligence', 'Software development'],
  Science: ['Climate change', 'Space', 'Health'],
  Business: ['Finance', 'Business failures', 'Business implications', 'Influencer marketing'],
  Finance: ['Cryptocurrency'],
  Politics: ['Elections'],
};
const capital = value => value.charAt(0).toUpperCase() + value.slice(1);
const groups = Object.entries(parents).reverse();
const primary = new Set(['Technology', 'Science', 'Politics', 'Culture', 'World', 'Business', 'General']);
export const subjects = [...new Set([...primary, ...Object.keys(catalog)])].sort();
const milestone = /\b(signed into law|takes effect|court rules|announces recall|declares emergency|files for bankruptcy|final verdict|resigns|ceasefire agreed|wins election)\b/;

export function classify(item, topic) {
  const members = item.articles || [];
  const titles = [...new Set([item.title, ...members.map(a => a.title)].map(phrase))];
  const supplied = new Set([...(item.tags || []), ...members.flatMap(a => a.tags || [])]);
  const labels = new Set([...supplied, capital(topic || 'general')]);
  for (const [name, forms] of terms) {
    if (forms.some(form => titles.some(t => t.includes(form)))) labels.add(name);
  }
  if (titles.some(t => /\b(influencers?|youtubers?|streamers?|creators?)\b/.test(t) &&
      /\b(feud|controversy|backlash|drama|scandal|claps back)\b/.test(t))) labels.add('Influencer drama');
  const kind = item.channel_id ? 'video' : item.articles ? 'story' : 'article';
  const source = item.title_source || item.source;
  const sourceKey = normalize(source);
  const creator = kind === 'video' ? sourceKey : '';
  if (creator && names.has(creator)) labels.add(names.get(creator));
  for (const [parent, children] of groups) if (children.some(label => labels.has(label))) labels.add(parent);
  const date = Date.parse(item.last_published || item.published);
  return { item, kind, source, sourceKey, creator, titles, labels, supplied, date,
    major: item.outlet_count >= 5 || titles.some(t => milestone.test(t)),
    search: normalize([item.title, source, ...members.map(a => a.title + ' ' + a.source), ...labels].join(' ')) };
}

export function suggestions(row) {
  const result = new Map();
  const add = (kind, name) => {
    if (!normalize(name) || name.length > 120 || /[";\n]/.test(name)) return;
    const rule = 'Hide ' + kind + ' "' + name + '"';
    result.set(rule, { rule, label: name, kind });
  };
  // Capitalization provides optional shortcuts, never automatic exclusions.
  const candidates = row.item.title.match(/\b(?:[A-Z][\p{L}\p{N}-]+)(?:\s+[A-Z][\p{L}\p{N}-]+){1,3}\b/gu) || [];
  for (const name of candidates.slice(0, 4)) {
    if (!names.has(normalize(name))) add('phrase', name);
  }
  for (const name of row.labels) if (!primary.has(name)) add('topic', name);
  for (const name of row.labels) if (primary.has(name)) add('topic', name);
  add(row.kind === 'video' ? 'creator' : 'publisher', row.source);
  return [...result.values()];
}

const DAY = 86400000;
function clause(raw) {
  const value = raw.trim();
  if (!value) return null;
  if (/^videos? (?:with|of) unknown (?:length|duration)$/i.test(value)) {
    return { label: 'video with unknown length', test: r => r.kind === 'video' && !(r.item.duration_seconds > 0) };
  }
  const duration = /^(?:videos? )?(?:over|longer than) (\d{1,4}) (minutes?|mins?|hours?)$/i.exec(value);
  if (duration && +duration[1]) {
    const seconds = +duration[1] * (/^hour/i.test(duration[2]) ? 3600 : 60);
    return { label: 'video longer than ' + seconds / 60 + ' min',
      test: r => r.kind !== 'video' ? false : r.item.duration_seconds > 0 ? r.item.duration_seconds > seconds : null };
  }
  const age = /^(?:(?:items?|stories|content|anything) )?older than (\d{1,4}) (hours?|days?|weeks?)$/i.exec(value);
  if (age && +age[1]) {
    const days = +age[1] * (/^week/i.test(age[2]) ? 7 : /^hour/i.test(age[2]) ? 1 / 24 : 1);
    return { label: value, test: (r, now) => Number.isFinite(r.date) ? now - r.date > days * DAY : null };
  }
  const count = /^(?:stories (?:with )?)?(fewer than|at least) (\d{1,3}) (?:outlets?|sources?)$/i.exec(value);
  if (count && +count[2]) return { label: value, test: r => r.kind === 'story' &&
    (count[1].toLowerCase() === 'at least' ? r.item.outlet_count >= +count[2] : r.item.outlet_count < +count[2]) };
  if (/^(?:videos? (over|longer)|older than|(?:items?|stories|content|anything) older|(?:stories (?:with )?)?(?:fewer than|at least))\b/i.test(value)) return null;
  if (/^major (developments|updates)$/i.test(value)) return { label: 'major development', test: r => r.major };
  const kind = /^(videos?|stories|story|articles?)$/i.exec(value);
  if (kind) return { label: value, test: r => value.toLowerCase().startsWith(r.kind.slice(0, 3)) };
  const part = /^(?:(publisher|creator|category|topic|phrase|entity|person|company|place|industry|event|format|intent|theme)\s+)?(?:"([^"]+)"|([^"]+))$/i.exec(value);
  if (!part) return null;
  const scope = part[1]?.toLowerCase();
  const term = part[2] || part[3];
  const key = normalize(term);
  if (!key || (!scope && !part[2] && /^(publisher|creator|topic|entity|phrase|category|person|company|place|industry|event|format|intent|theme|unless|if|not|and|or)$/i.test(term))) return null;
  if (scope === 'publisher' || scope === 'creator') {
    return { label: scope + ' “' + term + '”', test: r => (r.kind === 'video') === (scope === 'creator') && r.sourceKey === key };
  }
  if (scope === 'phrase') return { label: 'headline contains “' + term + '”', test: r => r.titles.some(t => t.includes(' ' + key + ' ')) };
  const label = names.get(key) || capital(key);
  const known = primary.has(label) || Object.hasOwn(catalog, label);
  return { label: known ? label : 'headline or creator “' + term + '”',
    test: r => r.labels.has(label) || (!known && (r.creator === key || r.titles.some(t => t.includes(' ' + key + ' ')))) };
}

// A small expression grammar, with quoted names, parentheses, NOT > AND > OR.
// Unknown time and length stay unknown through negation.
function expression(text) {
  const tokens = [], operators = /"[^"]*"|[()]|\b(?:and|or|not|unless|except for)\b/gi;
  let start = 0;
  for (const match of text.matchAll(operators)) {
    if (match[0].startsWith('"')) continue;
    const raw = text.slice(start, match.index).trim();
    if (raw) tokens.push(clause(raw));
    tokens.push(match[0].toLowerCase());
    start = match.index + match[0].length;
  }
  if (text.slice(start).trim()) tokens.push(clause(text.slice(start)));
  let pos = 0;
  function take(token) {
    if (tokens[pos] !== token) return false;
    pos++;
    return true;
  }
  function factor() {
    if (take('not')) {
      const node = factor();
      return node && { label: 'NOT ' + node.label, test: (row, now) => {
        const result = node.test(row, now);
        return result == null ? null : !result;
      } };
    }
    if (take('(')) {
      const node = disjunction();
      return take(')') ? node : null;
    }
    const node = tokens[pos++];
    return node?.test ? node : null;
  }
  function combine(op, parse) {
    const nodes = [parse()];
    while (take(op)) nodes.push(parse());
    if (!nodes.every(Boolean)) return null;
    if (nodes.length === 1) return nodes[0];
    const decisive = op === 'or';
    return { label: '(' + nodes.map(n => n.label).join(' ' + op.toUpperCase() + ' ') + ')',
      test: (row, now) => {
        let uncertain = false;
        for (const node of nodes) {
          const result = node.test(row, now);
          if (result === decisive) return decisive;
          if (result == null) uncertain = true;
        }
        return uncertain ? null : !decisive;
      } };
  }
  function disjunction() { return combine('or', () => combine('and', factor)); }
  const main = disjunction();
  if (!main) return null;
  const exception = take('unless') || take('except for');
  const except = exception && disjunction();
  if (pos !== tokens.length || (exception && !except)) return null;
  return { label: 'Hide ' + main.label + (except ? ' unless ' + except.label : ''),
    matches: (row, now) => main.test(row, now) === true && (!except || except.test(row, now) === false) };
}

export function parseRule(raw) {
  if (typeof raw !== 'string' || raw.length > 240 || /[\r\n;]/.test(raw)) return null;
  const text = raw.trim().replace(/[.!]$/, '').replace(/\s+/g, ' ').replaceAll('’', "'");
  const major = /^only (?:show(?: me)? )?major (?:developments|updates)(?: (?:about|in|on|for) (.+))?$/i.exec(text);
  if (major) return expression((major[1] ? '(' + major[1] + ') AND ' : '') + 'NOT major developments');
  const conditional = /^only show(?: me)? (.+?) (?:when|if) (.+)$/i.exec(text);
  if (conditional) return expression(conditional[1] + ' unless ' + conditional[2]);
  const command = /^(?:hide|skip|exclude|avoid|mute|i don't care about|don't show me) (.+)$/i.exec(text);
  return command ? expression(command[1]) : null;
}

export function validRules(list) {
  return Array.isArray(list) && list.length <= 500 && list.every(rule => parseRule(rule));
}

export function filterRows(rows, { rules = [], hidden = [], opened = [] } = {}, now = Date.now()) {
  const parsed = rules.map(rule => [rule, parseRule(rule)]);
  const exact = new Set(hidden.flatMap(item => [item.id, ...(item.members || [])]));
  const seen = new Set(opened.flatMap(item => [item.id, ...(item.members || [])]));
  return rows.map(row => {
    const item = row.item;
    const reasons = [];
    if (exact.has(item.id) || item.articles?.some(a => exact.has(a.id))) reasons.push('Hidden individually');
    if (seen.has(item.id) || item.articles?.some(a => seen.has(a.id))) {
      reasons.push('Already opened');
    }
    for (const [rule, parsedRule] of parsed) if (parsedRule?.matches(row, now)) reasons.push(rule);
    return { ...row, reasons, excluded: reasons.length > 0 };
  });
}

export function newsItems(edition) {
  const members = new Set(edition.stories.flatMap(s => s.articles.map(a => a.id)));
  return [...edition.stories, ...edition.reads.filter(a => !members.has(a.id))];
}

export function orderRows(rows, order) {
  return [...rows].sort((a, b) => {
    if (order === 'coverage') {
      const breadth = (b.item.outlet_count || 1) - (a.item.outlet_count || 1);
      if (breadth) return breadth;
    }
    return (b.date || 0) - (a.date || 0) || a.item.id.localeCompare(b.item.id);
  });
}
