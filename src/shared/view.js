// View rules shared by the worker, popup, brief and settings, so "what is visible" has one definition.
// (The floating card is a content script and can't import modules; tests/review.test.mjs checks its copies.)
export { sortKey } from './util.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const safeUrl = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : '#'; } catch { return '#'; } };

/** Is this source being polled? (Not muted, and its category is switched on.) */
export const isSourceOn = (src, settings = {}) =>
  !(settings.disabledSources || []).includes(src.id) && (settings.categories || {})[src.category] !== false;

/** The items the user should see, after category, source, "not interested" and rumor filters. */
export function visibleItems(items = [], settings = {}, hiddenIds = []) {
  const disabled = new Set(settings.disabledSources || []), hidden = new Set(hiddenIds || []);
  return items.filter((i) => (settings.categories || {})[i.category] !== false && !disabled.has(i.sourceId) &&
    !hidden.has(i.id) && (settings.showUnconfirmed || !i.unconfirmed));
}

/** Unread items. Once someone follows things, only news *for them* counts: 40 unread is noise, 3 is useful. */
export function unreadItems(visible, feed, lastSeenAt = 0) {
  const mine = feed?.personal ? new Set(feed.forYou.map((f) => f.id)) : null;
  return visible.filter((i) => !i.seed && i.firstSeen > lastSeenAt && (!mine || mine.has(i.id)));
}

/** Boop's mood: excited = a new launch, curious = other news, sleepy = all quiet.
 *  During a service problem Boop stays awake and calm: a red mark says so, not a sad face. */
export function moodOf(visible, unread) {
  return visible.some((i) => i.status === 'active') ? 'curious'
    : unread.some((i) => i.category === 'launch') ? 'excited'
    : unread.length ? 'curious' : 'sleepy';
}

/** A hidden site also covers its sub-domains (hiding google.com hides mail.google.com). */
export const siteMatches = (host, rule) => host === rule || host.endsWith('.' + rule);
export const isSiteHidden = (host, hiddenSites = []) => (hiddenSites || []).some((h) => siteMatches(host, h));

/** Read-modify-write of settings, one at a time across all extension pages, so quick changes never overwrite each other. */
export function updateSettings(fn) {
  const run = async () => {
    const { settings = {} } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: fn({ ...settings }) });
  };
  return navigator.locks ? navigator.locks.request('ai-boop-settings', run) : run();
}

/** API keys live outside `settings`, because `settings` is loaded into every web page with the card. */
export const KEYS = { claude: 'secret.claudeApiKey', gemini: 'secret.geminiApiKey' };
export async function loadKeys() {
  const d = await chrome.storage.local.get(Object.values(KEYS));
  return Object.fromEntries(Object.entries(KEYS).map(([model, k]) => [model, d[k] || '']));
}
