// Personal ranking: what goes in "For you" and which stories "Catch me up" tells. Pure → unit-testable.
// The worker writes the result to storage; the card only draws it.
import { COMPANIES, TOPICS } from '../shared/config.js';
import { sortKey } from '../shared/util.js';

const HOUR = 3600e3;
const WINDOW_H = 72;
const BASE = { launch: 40, breaking: 26, trending: 20, tools: 18, curators: 16, research: 14, opensource: 14, outage: 20 };

/** Companies a headline is about. */
export function companiesIn(item) {
  // "X is trending on Hugging Face" / "Claude: elevated errors": look at the subject, plus the author of official posts.
  const text = item.trust === 'official' ? `${item.source}: ${item.title}` : item.title;
  return Object.keys(COMPANIES).filter((k) => COMPANIES[k].match.test(text));
}

/** Why this story is for you, in words, or '' if it isn't something you follow. */
export function reasonFor(item, { companies = [], topics = [] } = {}) {
  if (item.status === 'active') return 'Happening now';
  const c = companiesIn(item).find((k) => companies.includes(k));
  if (c) return `Because you follow ${COMPANIES[c].label}`;
  return topics.includes(item.category) ? `Because you follow ${TOPICS[item.category].toLowerCase()}` : '';
}

/** How big a story is right now. Whole hours only, so the order doesn't shuffle every minute under the reader. */
export function scoreOf(item, why, now) {
  const age = Math.max(0, Math.floor((now - sortKey(item)) / HOUR));
  return (BASE[item.category] ?? 10)
    + (item.status === 'active' ? 60 : -1.5 * age)
    + (item.trust === 'official' ? 8 : 0) + (item.hot ? 14 : 0)
    + Math.min(item.alsoOn?.length || 0, 6) * 5
    + (/you follow/.test(why) ? 20 : 0);
}

/** Best first, but each further story of the same kind or source counts for less, so one topic can't fill the list. */
function pickVaried(list, n) {
  const left = [...list], out = [], cats = {}, sources = {};
  while (left.length && out.length < n) {
    let best = 0, bestScore = -Infinity;
    left.forEach((x, i) => {
      const s = x.score - 8 * (cats[x.item.category] || 0) - 12 * (sources[x.item.source] || 0);
      if (s > bestScore) { bestScore = s; best = i; }
    });
    const [x] = left.splice(best, 1);
    cats[x.item.category] = (cats[x.item.category] || 0) + 1;
    sources[x.item.source] = (sources[x.item.source] || 0) + 1;
    out.push({ id: x.item.id, why: x.why });
  }
  return out;
}

/**
 * @param {object[]} visible  items after the person's filters
 * @returns {{personal: boolean, forYou: {id, why}[], top: {id, why}[]}}
 */
export function buildFeed(visible, settings = {}, now = Date.now()) {
  const follows = settings.follows || {};
  const personal = !!(follows.companies?.length || follows.topics?.length);
  const all = visible
    .filter((i) => i.status === 'active' || (i.status !== 'resolved' && now - sortKey(i) < WINDOW_H * HOUR))
    .map((item) => { const why = reasonFor(item, follows); return { item, why, score: scoreOf(item, why, now) }; });

  const top = pickVaried(all, 15);
  if (!personal) return { personal, forYou: pickVaried(all, 20), top };
  const forYou = pickVaried(all.filter((x) => x.why), 30);
  // Follow one small company on a slow day and the list would be empty: fill up with the day's big stories.
  const have = new Set(forYou.map((f) => f.id));
  for (const t of top) if (forYou.length < 5 && !have.has(t.id)) forYou.push({ ...t, why: 'Big story today' });
  return { personal, forYou, top };
}
