// Watches: things the agent promised to keep an eye on. The background worker checks them for as long as Chrome is open.
import { LIMITS } from '../shared/config.js';
import { SERVICES, newsMatch, readRepo, readStatus } from './live-data.js';

export const MAX_WATCHES = 10;
// GitHub allows 60 lookups an hour without an account, so ten star watches must stay under that.
const EVERY_MIN = { service_problem: 2, news: 1, github_stars: 15 };

export const describeWatch = (w) => ({
  service_problem: () => `When ${SERVICES[w.target].label} has a problem`,
  news: () => `When there is news about “${w.target}”`,
  github_stars: () => `When ${w.target} reaches ${w.threshold.toLocaleString('en-US')} stars`,
}[w.type]());

/** Read-modify-write of the list, one at a time across the page and the worker. */
export function updateWatches(fn) {
  const run = async () => {
    const { watches = [] } = await chrome.storage.local.get('watches');
    const next = fn(watches);
    if (next !== watches) await chrome.storage.local.set({ watches: next });
    return next;
  };
  return globalThis.navigator?.locks ? navigator.locks.request('ai-boop-watches', run) : run();
}

export const sameWatch = (a, b) => a.type === b.type && a.target.toLowerCase() === b.target.toLowerCase() && a.threshold === b.threshold;

/** Checks one watch. Returns what changed in it, plus an alert when the moment has come. */
async function checkOne(w, items, env) {
  const { now } = env;
  if (w.type === 'news') {
    const fresh = items.filter((i) => {
      if (i.seed || i.firstSeen <= w.seenUntil || now - (i.ts || now) > LIMITS.newWindowHours * 3600e3) return false;
      const { wanted, hits } = newsMatch(i, w.target);
      return wanted > 0 && hits === wanted;
    });
    if (!fresh.length) return {};
    const more = fresh.length > 1 ? ` (+${fresh.length - 1} more)` : '';
    return { change: { seenUntil: Math.max(...fresh.map((i) => i.firstSeen)), firedAt: now }, alert: { title: `News about ${w.target}`, message: fresh[0].title + more, url: fresh[0].url } };
  }
  try {
    if (w.type === 'service_problem') {
      const s = await readStatus(w.target, env), bad = s.state === 'problem';
      const change = { checkedAt: now, error: null, inProblem: bad };
      if (!bad || w.inProblem) return { change };
      return { change: { ...change, firedAt: now }, alert: { title: `${s.service} has a problem`, message: s.problems[0].title, url: s.problems[0].link } };
    }
    const r = await readRepo(w.target, env), change = { checkedAt: now, error: null, last: r.stars };
    if (r.stars < w.threshold) return { change };
    return { change: { ...change, firedAt: now, done: true }, alert: { title: `${r.repo} reached ${w.threshold.toLocaleString('en-US')} stars`, message: `It has ${r.stars.toLocaleString('en-US')} stars now.`, url: r.link } };
  } catch (e) { return { change: { checkedAt: now, error: String(e.message).split('. ')[0] } }; }
}

/** Checks every watch that is due. Returns { changes: Map(id → change), alerts }. */
export async function checkWatches(watches, items, env) {
  const due = watches.filter((w) => !w.done && !(w.checkedAt > env.now - EVERY_MIN[w.type] * 60e3 + LIMITS.dueGraceMs));
  const results = await Promise.all(due.map((w) => checkOne(w, items, env)));
  return {
    changes: new Map(due.map((w, i) => [w.id, results[i].change]).filter(([, c]) => c)),
    alerts: results.map((r) => r.alert).filter(Boolean),
  };
}
