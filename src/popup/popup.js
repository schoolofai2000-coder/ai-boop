import { icon } from '../shared/icons.js';
import { SOURCES } from '../shared/config.js';
import { timeAgo } from '../shared/util.js';
import { MOOD_TEXT, paintLogos } from '../shared/face.js';
import { esc, safeUrl, sortKey, isSourceOn, isSiteHidden, moodOf, siteMatches, unreadItems, updateSettings, visibleItems } from '../shared/view.js';

const $ = (id) => document.getElementById(id);
let tabHost = null, tabId = null;
let seenBefore = null;      // what "new for you" is measured against: the state when the popup opened

async function load() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab?.id ?? null;
  // The card knows which site it is on, so AI Boop needs no permission to see your tabs' addresses.
  if (tabId != null) tabHost = (await chrome.tabs.sendMessage(tabId, { type: 'whichSite' }).catch(() => null))?.host || null;
  render(await chrome.storage.local.get(null));
  // Opening the popup counts as having seen the new updates (clears the badge).
  setTimeout(() => chrome.storage.local.set({ 'ui.lastSeenAt': Date.now() }), 1500);
}

function render(d) {
  const settings = d.settings || {};
  const items = visibleItems(d.items, settings, d['feedback.hidden']);
  const lastSeen = (seenBefore ??= d['ui.lastSeenAt'] || 0);

  $('t-today').textContent = items.filter((i) => sortKey(i) >= Date.now() - 86400e3).length;
  const fresh = unreadItems(items, d.feed, lastSeen), mood = moodOf(items, fresh);
  $('t-new').textContent = fresh.length;
  paintLogos(mood);
  document.querySelector('.logo').title = items.some((i) => i.status === 'active') ? 'An AI service has problems' : MOOD_TEXT[mood];
  $('t-launch').textContent = items.filter((i) => i.category === 'launch' && sortKey(i) >= Date.now() - 86400e3).length;

  const st = d.syncStatus?.state;
  $('status').textContent = st === 'syncing' ? 'Updating…' : navigator.onLine === false || st === 'offline' ? 'Offline · showing saved' : st === 'error' ? 'Reconnecting…' : d.lastPoll ? `Live · updated ${timeAgo(d.lastPoll)} ago`.replace('now ago', 'just now') : 'Connecting…';
  $('refresh').classList.toggle('spin', st === 'syncing');

  const outages = items.filter((i) => i.status === 'active');
  $('outage').hidden = !outages.length;
  $('outage').textContent = outages.length > 1 ? `${outages.length} service problems right now` : outages[0]?.title || '';
  $('outage').title = outages.map((o) => o.title).join('\n');

  const byId = new Map(items.map((i) => [i.id, i]));
  const latest = (d.feed?.forYou || []).filter((f) => byId.has(f.id)).slice(0, 3).map((f) => ({ ...byId.get(f.id), why: f.why }));
  $('latest').innerHTML = latest.length ? latest.map((i) => `<li><a href="${esc(safeUrl(i.url))}" target="_blank" rel="noopener">${icon(i.category)}<span><span class="t">${esc(i.title)}</span><span class="m">${esc(i.source)} · ${timeAgo(sortKey(i))}${i.why ? ` · ${esc(i.why)}` : ''}</span></span></a></li>`).join('')
    : '<li class="small muted" style="padding:8px 0">Fetching the first updates…</li>';

  $('enabled').checked = settings.enabled !== false;
  $('host').textContent = tabHost || 'this site';
  $('siteOn').disabled = !tabHost || settings.enabled === false;
  $('siteOn').checked = !!tabHost && !isSiteHidden(tabHost, settings.hiddenSites);

  const st2 = d.sourceState || {};
  const active = SOURCES.filter((s) => isSourceOn(s, settings));
  const healthy = active.filter((s) => st2[s.id] && !st2[s.id].lastError).length;
  $('health').textContent = `${healthy}/${active.length} sources healthy`;
}

$('enabled').addEventListener('change', (e) => updateSettings((s) => ({ ...s, enabled: e.target.checked })));
$('siteOn').addEventListener('change', (e) => updateSettings((s) => {
  // Switching on removes every rule that hides this site, including one on its parent domain.
  const others = (s.hiddenSites || []).filter((h) => !siteMatches(tabHost, h));
  return { ...s, hiddenSites: e.target.checked ? others : [...new Set([...(s.hiddenSites || []), tabHost])] };
}));
$('refresh').addEventListener('click', () => { $('refresh').classList.add('spin'); chrome.runtime.sendMessage({ type: 'refresh' }).catch(() => {}).finally(async () => render(await chrome.storage.local.get(null))); });
// Play the stories on the card if it's on this page; otherwise the daily brief does the same job.
$('catchup').addEventListener('click', async () => {
  const r = tabHost && tabId != null ? await chrome.tabs.sendMessage(tabId, { type: 'catchUp' }).catch(() => null) : null;
  if (!r?.ok) await chrome.runtime.sendMessage({ type: 'openBrief' });
  window.close();
});
$('ask').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'openAsk' }).then(() => window.close()));
$('brief').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'openBrief' }).then(() => window.close()));
$('options').addEventListener('click', () => chrome.runtime.openOptionsPage().then(() => window.close()));
$('feedback').addEventListener('click', (e) => { e.preventDefault(); chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html#feedback') }); window.close(); });

chrome.storage.onChanged.addListener(async (_c, area) => { if (area === 'local') render(await chrome.storage.local.get(null)); });
load();
