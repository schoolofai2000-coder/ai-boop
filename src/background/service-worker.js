// AI Boop background service worker.
// One shared fetcher for the whole browser: every tab's widget reads from chrome.storage,
// so 50 open tabs cost the same network traffic as one.
import { SOURCES, DEFAULT_SETTINGS, LIMITS, CATEGORIES } from '../shared/config.js';
import { requestUrl, parseSource, labelLegacy } from './sources.js';
import { compactItems, handOverOutage, mergeItems, resolveOutages, pruneItems, nextDelayMin } from './store.js';
import { buildFeed } from './feed.js';
import { checkWatches, describeWatch, updateWatches } from '../agent/watches.js';
import { KEYS, isSourceOn, moodOf, unreadItems, updateSettings, visibleItems } from '../shared/view.js';

const POLL_ALARM = 'poll';

// ---------- lifecycle ----------
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await ensureDefaults();
  if (reason === 'update') {
    // New version, possibly better de-dup/verification rules: re-apply them to what's already stored.
    await idle();
    const { items = [] } = await chrome.storage.local.get('items');
    if (items.length) await chrome.storage.local.set({ items: compactItems(items.map(({ summary, ...i }) => labelLegacy(i, SOURCES))) });
  }
  await chrome.alarms.create(POLL_ALARM, { periodInMinutes: 1 });
  forcePoll({ full: true });      // re-read every feed with this version's parsers, not a cached "304"
  if (reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html?welcome=1') });
});

chrome.runtime.onStartup.addListener(async () => {
  if (!(await chrome.alarms.get(POLL_ALARM))) await chrome.alarms.create(POLL_ALARM, { periodInMinutes: 1 });
  poll();
});

chrome.alarms.onAlarm.addListener((a) => { if (a.name === POLL_ALARM) return poll().then(runWatches); });

// Belt and braces: alarms can be lost (e.g. extension disabled and re-enabled). Every time the
// worker starts, make sure the poll alarm exists.
chrome.alarms.get(POLL_ALARM).then((a) => { if (!a) chrome.alarms.create(POLL_ALARM, { periodInMinutes: 1 }); }).catch(() => {});

async function ensureDefaults() {
  // Up to v1.3.0 the API key sat inside `settings`, which the card loads on every page. Move it out.
  const { settings } = await chrome.storage.local.get('settings');
  if (settings?.claudeApiKey) await chrome.storage.local.set({ [KEYS.claude]: settings.claudeApiKey });
  await updateSettings(({ claudeApiKey, ...s }) => mergeSettings(s));
}

export function mergeSettings(s = {}) {
  return { ...DEFAULT_SETTINGS, ...s, categories: { ...DEFAULT_SETTINGS.categories, ...(s.categories || {}) } };
}

async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return mergeSettings(settings);
}

// ---------- polling ----------
let inflight = null;
/** Single-flight: concurrent callers share one poll. */
function poll(opts = {}) {
  if (!inflight) inflight = doPoll(opts).catch((e) => console.error('[AI Boop] poll failed', e)).finally(() => { inflight = null; });
  return inflight;
}

/** Wait until no poll is running (a loop, because another caller may start one first). */
async function idle() { while (inflight) await inflight; }

/** A poll that must really happen now, with current settings: never joins one that is already under way. */
async function forcePoll(opts = {}) { await idle(); return poll({ force: true, ...opts }); }

async function setStatus(state, at, always = false) {
  const { syncStatus } = await chrome.storage.local.get('syncStatus');
  if (always || syncStatus?.state !== state) await chrome.storage.local.set({ syncStatus: { state, at } });
}

/** force = ignore the schedule · manual = the user asked, show progress · full = also ignore caches (re-read whole feeds) */
async function doPoll({ force = false, manual = false, full = false } = {}) {
  const now = Date.now();
  const settings = await getSettings();
  const { sourceState = {} } = await chrome.storage.local.get('sourceState');
  if (navigator.onLine === false) return setStatus('offline', now, manual);
  if (full) for (const st of Object.values(sourceState)) { delete st.etag; delete st.lastModified; }
  const due = SOURCES.filter((s) => {
    if (!isSourceOn(s, settings)) return false;
    const st = sourceState[s.id] || {};
    if (st.limitedUntil > now) return false;                    // "429 slow down" also applies to the Refresh button
    if (force) return full || !(st.lastOk > now - LIMITS.manualGapMs);
    // Grace window: alarms fire a few seconds early/late; without it a 5-min source would wait 6.
    return !(st.nextAt > now + LIMITS.dueGraceMs);
  });
  if (!due.length) return;

  // Only announce "Updating…" for a refresh the user asked for; background polls stay silent.
  if (manual) await chrome.storage.local.set({ syncStatus: { state: 'syncing', at: now } });
  const results = await mapLimit(due, LIMITS.concurrency, (s) => fetchSource(s, sourceState[s.id] || {}, now));

  // Nothing reachable, including sources that were fine before → it's our connection, not them. Don't count it as
  // failures: after a few offline hours the back-off would otherwise keep every source silent for hours more.
  if (results.length > 1 && results.every((r) => r.unreachable) && results.some((r) => !sourceState[r.src.id]?.failCount)) {
    return setStatus('offline', now, manual);
  }

  const { items: storedItems = [], syncStatus: prevStatus, feed: prevFeed, 'feedback.hidden': hiddenIds } =
    await chrome.storage.local.get(['items', 'syncStatus', 'feed', 'feedback.hidden']);
  // Unconfirmed reports (rumors, leaks, "sources say", questions) are hidden unless the user opts in.
  const allowed = (i) => settings.showUnconfirmed || !i.unconfirmed;
  let items = storedItems.filter(allowed);
  const added = [], resolved = [];
  for (const r of results) {
    const st = (sourceState[r.src.id] = { ...(sourceState[r.src.id] || {}), ...r.state });
    if (!r.items) continue;
    const seed = !st.seeded;
    if (r.src.type === 'statuspage') items = handOverOutage(items, r.src.id, r.items);
    const m = mergeItems(items, r.items.filter(allowed), now, { seed });
    items = m.items;
    if (!seed) {
      added.push(...m.added.map((a) => ({ item: a, src: r.src, ts: a.ts })));
      // The press was first and the official post just confirmed it: that is still the big moment to announce.
      added.push(...m.absorbed.filter((a) => r.src.notify && !NOTIFIES.has(a.prevSourceId)).map((a) => ({ item: a.item, src: r.src, ts: a.inc.ts })));
    }
    if (r.src.type === 'statuspage') {
      const res = resolveOutages(items, r.src.id, r.items.map((i) => i.id), now);
      items = res.items;
      // "Back to normal" only when nothing else is wrong there.
      if (!items.some((i) => i.sourceId === r.src.id && i.status === 'active')) resolved.push(...res.resolved.map((a) => ({ item: a, src: r.src })));
    }
    st.seeded = true;
  }
  const announce = added.filter(({ item, src, ts }) => src.notify && !item.notified && now - (ts || now) < LIMITS.notifyMaxAgeMin * 60e3);
  for (const { item } of announce) item.notified = true;
  items = pruneItems(items, now);

  // Overall health = all enabled sources, not just this batch (one flaky feed ≠ "Reconnecting…").
  const enabled = SOURCES.filter((s) => isSourceOn(s, settings));
  const healthy = enabled.filter((s) => sourceState[s.id] && !sourceState[s.id].lastError).length;
  const state = healthy ? 'ok' : 'error';

  // Every storage write is broadcast to every open tab, so only write what actually changed.
  const update = { sourceState };
  if (results.some((r) => !r.state.lastError)) update.lastPoll = now;    // never claim "updated now" if nothing was fetched
  if (JSON.stringify(items) !== JSON.stringify(storedItems)) update.items = items;
  // Same write as the items, so no tab ever shows a ranking that doesn't match its news.
  const feed = buildFeed(visibleItems(items, settings, hiddenIds), settings, now);
  if (JSON.stringify(feed) !== JSON.stringify(prevFeed)) update.feed = feed;
  if (manual || prevStatus?.state !== state) update.syncStatus = { state, at: now };
  await chrome.storage.local.set(update);
  await notify(announce, resolved, settings, now);
  await refreshDerived();
}

async function fetchSource(src, prev, now) {
  const headers = {};
  if (prev.etag) headers['If-None-Match'] = prev.etag;
  if (prev.lastModified) headers['If-Modified-Since'] = prev.lastModified;
  if (src.type === 'github') headers.Accept = 'application/vnd.github+json';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), LIMITS.fetchTimeoutMs);
  const started = Date.now();
  let responded = false;
  try {
    const res = await fetch(requestUrl(src, now), { headers, signal: ctrl.signal, cache: 'no-cache' });
    responded = true;
    const okState = { failCount: 0, lastError: null, limitedUntil: 0, lastOk: now, nextAt: now + src.ttlMin * 60e3, latencyMs: Date.now() - started };
    if (res.status === 304) return { src, state: { ...okState, notModified: true } };
    if (res.status === 429 || res.status === 503) {
      // The server asked us to slow down: honour Retry-After (seconds or a date), at least one normal interval.
      const ra = res.headers.get('retry-after');
      const waitMs = ra ? (/^\d+$/.test(ra) ? +ra * 1000 : Date.parse(ra) - now) : 0;
      const failCount = (prev.failCount || 0) + 1;
      const nextAt = now + Math.max(waitMs || 0, nextDelayMin(src.ttlMin, failCount) * 60e3);
      return { src, state: { failCount, lastError: `HTTP ${res.status} (rate limited)`, lastFail: now, nextAt, limitedUntil: nextAt } };
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = src.type === 'rss' ? await res.text() : await res.json();
    const items = parseSource(src, body, now);
    return {
      src, items,
      state: { ...okState, notModified: false, lastCount: items.length, etag: res.headers.get('etag'), lastModified: res.headers.get('last-modified') },
    };
  } catch (e) {
    const failCount = (prev.failCount || 0) + 1;
    return {
      src, unreachable: !responded,
      state: {
        failCount,
        lastError: e.name === 'AbortError' ? 'Timed out' : String(e.message || e),
        lastFail: now,
        nextAt: now + nextDelayMin(src.ttlMin, failCount) * 60e3,
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

async function mapLimit(list, limit, fn) {
  const out = new Array(list.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (i < list.length) { const idx = i++; out[idx] = await fn(list[idx]); }
  });
  await Promise.all(workers);
  return out;
}

// ---------- notifications ----------
const NOTIFIES = new Set(SOURCES.filter((s) => s.notify).map((s) => s.id));

async function notify(fresh, resolved, settings, now) {
  if (!settings.notifications) return;
  const resolvedNotify = resolved.filter(({ src }) => src.notify);

  const toSend = fresh.slice(0, 3).map(({ item, src }) => ({
    title: `${CATEGORIES[item.category].icon} ${item.category === 'outage' ? 'Outage' : 'New from ' + src.name}`,
    message: item.title,
    url: item.url,
  }));
  if (fresh.length > 3) toSend.push({ title: '⚡ AI Boop', message: `${fresh.length - 3} more big updates — open the card to see them`, url: null });
  for (const { item } of resolvedNotify) toSend.push({ title: '✅ Back to normal', message: item.title.replace(/:.*/, '') + ' has recovered', url: item.url });

  for (const n of toSend) await showNotification(n);
}

async function showNotification({ title, message, url }) {
  const id = `boop-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  if (url) await chrome.storage.session.set({ [`notif:${id}`]: url });
  chrome.notifications.create(id, { type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), title, message, contextMessage: 'AI Boop', priority: 1 });
}

// ---------- watches the agent set up ----------
let watching = null;
/** One round at a time. These alerts were asked for one by one, so they don't depend on the notifications setting. */
function runWatches() {
  watching ??= doRunWatches().catch((e) => console.error('[AI Boop] watches failed', e)).finally(() => { watching = null; });
  return watching;
}

async function doRunWatches() {
  const { watches = [], items = [], settings, 'feedback.hidden': hiddenIds } = await chrome.storage.local.get(['watches', 'items', 'settings', 'feedback.hidden']);
  if (!watches.some((w) => !w.done) || navigator.onLine === false) return;
  const { changes, alerts } = await checkWatches(watches, visibleItems(items, mergeSettings(settings), hiddenIds), { now: Date.now(), fetch: (...a) => fetch(...a) });
  // Saved by id onto the current list: one may have been added or removed during the check.
  if (changes.size) await updateWatches((list) => list.map((w) => (changes.has(w.id) ? { ...w, ...changes.get(w.id) } : w)));
  for (const a of alerts) await showNotification(a);
}

chrome.notifications.onClicked.addListener(async (id) => {
  const key = `notif:${id}`;
  const { [key]: url } = await chrome.storage.session.get(key);
  if (url) chrome.tabs.create({ url });
  chrome.notifications.clear(id);
  chrome.storage.session.remove(key);
});

// ---------- everything derived from the news: ranking, badge, Boop's mood ----------
let derived = Promise.resolve();
/** One at a time, so an older calculation can never overwrite a newer one. */
function refreshDerived() {
  derived = derived.then(doRefreshDerived).catch((e) => console.error('[AI Boop] refresh failed', e));
  return derived;
}

async function doRefreshDerived() {
  const { items = [], settings, feed: prevFeed, 'ui.lastSeenAt': lastSeenAt = 0, 'feedback.hidden': hiddenIds = [] } =
    await chrome.storage.local.get(['items', 'settings', 'feed', 'ui.lastSeenAt', 'feedback.hidden']);
  const s = mergeSettings(settings);
  const visible = visibleItems(items, s, hiddenIds);
  const feed = buildFeed(visible, s, Date.now());
  if (JSON.stringify(feed) !== JSON.stringify(prevFeed)) await chrome.storage.local.set({ feed });
  const fresh = unreadItems(visible, feed, lastSeenAt), unread = fresh.length;
  const outage = visible.some((i) => i.status === 'active');
  // Blue for news, red only for an outage.
  await chrome.action.setBadgeBackgroundColor({ color: outage ? '#e30013' : '#0071e3' });
  await chrome.action.setBadgeTextColor?.({ color: '#ffffff' });
  await chrome.action.setBadgeText({ text: unread ? (unread > 99 ? '99+' : String(unread)) : outage ? '!' : '' });
  const mood = moodOf(visible, fresh);
  await chrome.action.setIcon?.({ path: { 16: `/icons/mood-${mood}-16.png`, 32: `/icons/mood-${mood}-32.png` } });
  await chrome.action.setTitle({ title: `AI Boop — ${unread} new${outage ? ' · outage in progress' : ''}` });
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.items || changes['ui.lastSeenAt'] || changes.settings || changes['feedback.hidden']) refreshDerived();
  if (changes.settings) {
    const before = mergeSettings(changes.settings.oldValue), after = mergeSettings(changes.settings.newValue);
    // A source or category was switched back on → fetch it now instead of waiting.
    const reenabled = JSON.stringify(before.disabledSources) !== JSON.stringify(after.disabledSources) ||
      JSON.stringify(before.categories) !== JSON.stringify(after.categories);
    if (reenabled) forcePoll({ force: false });      // only what's due, but with the new settings
    // Showing/hiding unconfirmed reports: re-fetch everything so the list matches the setting right away.
    if (!!before.showUnconfirmed !== !!after.showUnconfirmed) forcePoll({ full: true, manual: true });
  }
});

// ---------- messages from widget / popup / pages ----------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    switch (msg?.type) {
      case 'refresh':
        await forcePoll({ manual: true });
        return { ok: true };
      case 'openBrief': await chrome.tabs.create({ url: chrome.runtime.getURL('src/brief/brief.html') }); return { ok: true };
      case 'openAsk': await chrome.tabs.create({ url: chrome.runtime.getURL('src/agent/ask.html') }); return { ok: true };
      case 'testWatch': {
        const w = ((await chrome.storage.local.get('watches')).watches || []).find((x) => x.id === msg.id);
        if (w) await showNotification({ title: 'Test alert from AI Boop', message: `${describeWatch(w)}, you will see an alert like this.` });
        return { ok: !!w };
      }
      case 'openOptions':
        if (msg.section) await chrome.tabs.create({ url: chrome.runtime.getURL(`src/options/options.html#${encodeURIComponent(msg.section)}`) });
        else await chrome.runtime.openOptionsPage();
        return { ok: true };
      case 'clearData':
        await idle();                          // or the running poll would write the old data back
        await chrome.storage.local.remove(['items', 'feed', 'sourceState', 'lastPoll', 'feedback.hidden', 'ui.caughtUp']);
        await forcePoll({ full: true });
        return { ok: true };
      default: return { ok: false, error: 'unknown message' };
    }
  })().catch((e) => ({ ok: false, error: String(e?.message || e) })).then(sendResponse);   // always answer, or the caller waits forever
  return true; // keep the channel open for the async response
});

// Keyboard shortcut (Alt+Shift+B by default): minimize/expand the card on the current tab.
chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== 'toggle-card') return;
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab?.id) chrome.tabs.sendMessage(tab.id, { type: 'toggleCard' }).catch(() => {});
});
