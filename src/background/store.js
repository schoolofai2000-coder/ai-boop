// Pure feed-store logic: merge, de-duplicate, resolve outages, prune. No chrome.* here → unit-testable.
import { CATEGORIES, LIMITS, SOURCES } from '../shared/config.js';
import { canonicalUrl, degradedId, sameStory, sortKey } from '../shared/util.js';
export { sortKey };

const DUP_WINDOW_MS = 48 * 3600e3;
const NEW_WINDOW_MS = LIMITS.newWindowHours * 3600e3;

const prio = (cat) => CATEGORIES[cat]?.priority ?? 0;
// Which copy of a story becomes the headline: the most authoritative source first, then the category.
const TRUST_RANK = { official: 5, press: 4, research: 3, curator: 2, community: 1, unverified: 0 };
const authority = (it) => (TRUST_RANK[it.trust] ?? 1) * 100 + prio(it.category);
// Template titles ("X is trending on Hugging Face") only match by URL, never by wording.
const EXACT_ONLY = new Set(SOURCES.filter((s) => s.exactDedupeOnly).map((s) => s.id));

function findDuplicate(items, inc) {
  if (inc.category === 'outage') return null;
  const url = canonicalUrl(inc.url);
  const fuzzy = !EXACT_ONLY.has(inc.sourceId);
  return items.find((it) =>
    it.category !== 'outage' &&
    // Two posts from the same feed and publisher are two stories (e.g. v0.35.0rc1 and v0.35.0).
    !(it.sourceId === inc.sourceId && it.source === inc.source) && (
      canonicalUrl(it.url) === url ||
      (fuzzy && !EXACT_ONLY.has(it.sourceId) &&
        Math.abs((it.ts || 0) - (inc.ts || 0)) < DUP_WINDOW_MS && sameStory(it.title, inc.title))
    ));
}

/** Fold `inc` into the existing story `dup` (one row, "+N sources"); the more authoritative copy is the headline. */
function absorb(dup, inc) {
  dup.aliases = [...new Set([...(dup.aliases || []), inc.id, ...(inc.aliases || [])])];
  const also = new Set([...(dup.alsoOn || []), ...(inc.alsoOn || [])]);
  if (authority(inc) > authority(dup)) {
    also.add(dup.source);
    if (dup.meta) dup.metaFrom ||= dup.sourceId;      // who keeps the points/likes up to date
    Object.assign(dup, {
      title: inc.title, url: inc.url, source: inc.source, sourceId: inc.sourceId, trust: inc.trust,
      category: inc.category, unconfirmed: inc.unconfirmed,
    });
    if (!inc.unconfirmed) delete dup.unconfirmed;
  } else {
    also.add(inc.source);
  }
  if (!dup.meta && inc.meta) { dup.meta = inc.meta; dup.metaFrom = inc.sourceId; }
  if (inc.hot) dup.hot = true;
  also.delete(dup.source);
  dup.alsoOn = [...also].slice(0, 8);
}

/** "NEW" means: we haven't shown it before AND it actually happened recently. */
const isFresh = (it, now) => sortKey(it) >= now - NEW_WINDOW_MS;

/**
 * Merge freshly fetched items into the stored list.
 * @param {object[]} existing  stored items
 * @param {object[]} incoming  items from one source fetch
 * @param {number} now
 * @param {{seed?: boolean}} opts  seed=true on a source's very first fetch: items are stored but not flagged as new
 * @returns {{items: object[], added: object[], absorbed: {item: object, inc: object, prevSourceId: string}[]}}
 *
 * Items flagged `seed` are stored "quietly": no NEW tag, no badge, no notification. That covers a source's
 * first fetch and anything that was published more than LIMITS.newWindowHours ago (a late-discovered or
 * re-fetched old post is not news). Items from unverified outlets may only corroborate an existing story.
 */
export function mergeItems(existing, incoming, now, { seed = false } = {}) {
  const items = existing.map((it) => ({ ...it }));
  const byId = new Map();
  for (const it of items) {
    byId.set(it.id, it);
    for (const a of it.aliases || []) byId.set(a, it);
  }
  const added = [], absorbed = [];
  // Most authoritative first, so an outlet's copy can attach to the official post fetched in the same batch.
  const ordered = [...incoming].sort((a, b) => authority(b) - authority(a));

  for (const inc of ordered) {
    const known = byId.get(inc.id);
    if (known) {
      if (known.source === inc.source && known.sourceId === inc.sourceId) {
        // Still this source's own item → refresh title, score, outage status.
        Object.assign(known, { title: inc.title, meta: inc.meta ?? known.meta, score: inc.score ?? known.score, hot: inc.hot ?? known.hot });
        if (inc.unconfirmed) known.unconfirmed = true; else delete known.unconfirmed;
        if (inc.status) { known.status = inc.status; delete known.resolvedAt; }
      } else {
        // A secondary copy of a promoted story (e.g. the HN thread of an official launch):
        // never touch the official headline, just carry over its "hot" signal and live counts.
        if (inc.hot) known.hot = true;
        if (inc.meta && known.metaFrom === inc.sourceId) known.meta = inc.meta;
      }
      continue;
    }

    const dup = findDuplicate(items, inc);
    if (dup) {
      absorbed.push({ item: dup, inc, prevSourceId: dup.sourceId });
      absorb(dup, inc);
      byId.set(inc.id, dup);
      continue;
    }
    if (inc.trust === 'unverified') continue;     // can corroborate, can't originate

    const item = { ...inc, firstSeen: now };
    if (seed || !isFresh(item, now)) item.seed = true;
    items.push(item);
    byId.set(item.id, item);
    added.push(item);
  }
  return { items, added, absorbed };
}

/**
 * Re-run de-duplication over everything already stored (used after an update improves the rules).
 * Earliest-seen copy stays the row (so read/new state is kept); the most authoritative becomes the headline.
 */
export function compactItems(items) {
  const out = [];
  for (const it of [...items].sort((a, b) => (a.firstSeen || 0) - (b.firstSeen || 0))) {
    const copy = { ...it };
    const dup = copy.category === 'outage' ? null : findDuplicate(out, copy);
    if (dup) absorb(dup, copy);
    else if (copy.trust !== 'unverified') out.push(copy);
  }
  return out;
}

/**
 * A status page often shows "degraded" first, then names the incident (or the other way round at the end).
 * That is one outage: keep the same row and just give it the new id, so nobody is told "Back to normal" midway.
 */
export function handOverOutage(items, sourceId, incoming) {
  const ids = new Set(incoming.map((i) => i.id));
  const active = items.filter((i) => i.sourceId === sourceId && i.status === 'active');
  if (!ids.size || !active.length || active.some((i) => ids.has(i.id))) return items;
  const placeholder = degradedId(sourceId);
  const from = active.find((i) => i.id === placeholder) || (ids.has(placeholder) ? active[0] : null);
  return from ? items.map((i) => (i === from ? { ...i, id: incoming[0].id, url: incoming[0].url } : i)) : items;
}

/** Mark a status source's previously active problems as resolved when they no longer appear. */
export function resolveOutages(items, sourceId, activeIds, now) {
  const active = new Set(activeIds);
  const resolved = [];
  const next = items.map((it) => {
    if (it.sourceId === sourceId && it.status === 'active' && !active.has(it.id)) {
      const r = { ...it, id: `${it.id}~${now}`, status: 'resolved', resolvedAt: now, meta: 'Resolved ✓' };
      resolved.push(r);
      return r;
    }
    return it;
  });
  return { items: next, resolved };
}

/** Drop items older than the retention window and cap total size (newest kept). */
export function pruneItems(items, now) {
  const minTs = now - LIMITS.retentionDays * 86400e3;
  return items
    // Age is when it happened (not when we fetched it); ongoing outages stay until resolved.
    .filter((it) => it.status === 'active' || sortKey(it) >= minTs)
    .sort((a, b) => (b.status === 'active') - (a.status === 'active') || sortKey(b) - sortKey(a))
    .slice(0, LIMITS.maxStoredItems);
}

/** Exponential backoff after failures: ttl·2^n, capped. */
export function nextDelayMin(ttlMin, failCount) {
  if (!failCount) return ttlMin;
  return Math.min(ttlMin * 2 ** failCount, LIMITS.maxBackoffMin);
}
