// Regression tests from the v1.3.1 architecture review. Each one failed before its fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSource, parseStatus, requestUrl } from '../src/background/sources.js';
import { mergeItems, pruneItems } from '../src/background/store.js';
import { canonicalUrl, decodeEntities } from '../src/shared/util.js';
import { parseFeed } from '../src/background/rss.js';
import { SOURCES, LIMITS } from '../src/shared/config.js';
import { createChromeMock } from './chrome-mock.mjs';

const src = (id) => SOURCES.find((s) => s.id === id);
const MIN = 60e3, H = 3600e3, DAY = 86400e3;
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

let n = 0;
/** Boot a fresh service worker against a scripted network. `route(url, headers)` → {status, body, headers} or throws. */
async function boot(route, seedData = {}) {
  const m = createChromeMock();
  // Notifications are opt-in; switch them on here so that "no notification" checks prove something.
  Object.assign(m.chrome.storage.local.data, structuredClone({ ...seedData, settings: { notifications: true, ...seedData.settings } }));
  globalThis.chrome = m.chrome;
  const calls = [];
  const net = { route };
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), headers: opts.headers || {} });
    const r = await net.route(String(url), opts.headers || {});
    return { status: r.status ?? 200, ok: (r.status ?? 200) < 300, headers: new Headers(r.headers || {}), text: async () => r.body ?? '', json: async () => JSON.parse(r.body ?? '{}') };
  };
  await import(`../src/background/service-worker.js?review=${++n}`);
  const realNow = Date.now;
  return {
    ...m, calls, net, data: m.chrome.storage.local.data,
    alarm: async () => { await m.fire('onAlarm', { name: 'poll' }); await tick(); },
    message: (msg) => new Promise((resolve) => m.fire('onMessage', msg, {}, resolve)),
    at: (t) => { Date.now = () => t; }, done: () => { Date.now = realNow; },
  };
}
const rss = (items) => `<rss><channel>${items.map((i) => `<item><title>${i.title}</title><link>${i.url}</link><pubDate>${new Date(i.ts).toUTCString()}</pubDate></item>`).join('')}</channel></rss>`;
const quiet = (url) => ({ body: /hn\.algolia|api\/v2|api\.github|huggingface\.co\/api/.test(url) ? (/huggingface\.co\/api/.test(url) ? '[]' : '{}') : '<rss></rss>' });

// ---------- parsing ----------
test('one malformed character reference must not take a whole feed down', () => {
  assert.doesNotThrow(() => decodeEntities('bad &#99999999; ref'));
  assert.equal(parseFeed('<rss><item><title>A &#x110000; B</title><link>https://a.com/1</link></item><item><title>Fine</title><link>https://a.com/2</link></item></rss>').length, 2);
});

test('Atom titles with type="html" do not show raw tags; plain-text titles keep theirs', () => {
  const e = (attr, t) => parseFeed(`<feed><entry><title${attr}>${t}</title><link href="https://a.com/1"/></entry></feed>`)[0].title;
  assert.equal(e(' type="html"', 'Meet &lt;em&gt;Astra&lt;/em&gt;'), 'Meet Astra');
  assert.equal(e('', 'The &lt;dialog&gt; element'), 'The <dialog> element');
});

test('links that differ only in an identity parameter are different pages', () => {
  assert.notEqual(canonicalUrl('https://news.ycombinator.com/item?id=1'), canonicalUrl('https://news.ycombinator.com/item?id=2'));
  assert.notEqual(canonicalUrl('https://youtube.com/watch?v=a'), canonicalUrl('https://youtube.com/watch?v=b'));
  assert.equal(canonicalUrl('https://a.com/x?utm_source=q&ref=hn'), canonicalUrl('https://www.a.com/x/'));
});

test('a post dated slightly in the future is stored as "now", so 24h views agree', () => {
  const now = Date.now();
  const [it] = parseSource(src('openai'), rss([{ title: 'Hi', url: 'https://openai.com/x', ts: now + 30 * MIN }]), now);
  assert.ok(it.ts <= now);
});

test('every trending item we pick must survive pruning (no slot wasted on items too old to keep)', () => {
  const now = Date.now();
  const models = [12, 10, 9, 3, 2, 1].map((d, i) => ({ id: `org/m${'abcdef'[i]}x`, createdAt: new Date(now - d * DAY).toISOString(), likes: 1, downloads: 1 }));
  const parsed = parseSource(src('hf-models'), models, now);
  assert.equal(pruneItems(parsed, now).length, parsed.length);
  const since = decodeURIComponent(requestUrl(src('github'), now)).match(/created:>(\S+?)&/)[1];
  assert.ok(now - Date.parse(since) <= (LIMITS.retentionDays + 1) * DAY, 'GitHub query asks only for repos we can keep');
});

// ---------- store ----------
test('HN points on a merged story keep updating', () => {
  const now = Date.now();
  const hn = { id: 'hn:1', sourceId: 'hn', source: 'Hacker News', trust: 'community', category: 'trending', title: 'GPT-6.3 Astra', url: 'https://openai.com/a', ts: now, meta: '100 pts' };
  const off = { id: 'openai:1', sourceId: 'openai', source: 'OpenAI', trust: 'official', category: 'launch', title: 'Introducing GPT-6.3 Astra', url: 'https://openai.com/a', ts: now };
  for (const order of [[hn, off], [off, hn]]) {
    let { items } = mergeItems([], [order[0]], now);
    ({ items } = mergeItems(items, [order[1]], now));
    ({ items } = mergeItems(items, [{ ...hn, meta: '900 pts' }], now));
    assert.equal(items[0].meta, '900 pts');
  }
});

test('an ongoing outage is never pushed out by the size cap', () => {
  const now = Date.now();
  const many = Array.from({ length: LIMITS.maxStoredItems + 5 }, (_, i) => ({ id: 'x' + i, ts: now - i }));
  const out = pruneItems([...many, { id: 'down', status: 'active', ts: now - 3 * DAY }], now);
  assert.ok(out.some((i) => i.id === 'down'));
});

test('stored items carry no unused summary text (it is broadcast to every tab)', () => {
  const now = Date.now();
  const xml = `<rss><item><title>New LLM</title><link>https://openai.com/x</link><description>${'long '.repeat(80)}</description><pubDate>${new Date(now).toUTCString()}</pubDate></item></rss>`;
  assert.equal(parseSource(src('openai'), xml, now)[0].summary, undefined);
});

// ---------- worker ----------
test('clearing data while a poll is running re-downloads everything', async () => {
  const now = Date.now();
  let release; const gate = new Promise((r) => { release = r; });
  let slow = true;
  const w = await boot(async (url, h) => {
    if (slow) await gate;
    if (/openai\.com\/news/.test(url)) return h['If-None-Match'] ? { status: 304 } : { body: rss([{ title: 'Launch day', url: 'https://openai.com/l', ts: now }]), headers: { etag: 'v1' } };
    return quiet(url);
  }, { sourceState: { openai: { etag: 'v1', seeded: true, nextAt: 0 } } });
  w.fire('onAlarm', { name: 'poll' }); await tick();
  const cleared = w.message({ type: 'clearData' }); await tick();
  slow = false; release();
  await cleared;
  assert.equal((w.data.items || []).length, 1, 'feed must be re-read in full, not answered with 304');
});

test('a few offline hours must not leave sources waiting for hours afterwards', async () => {
  let online = false;
  const w = await boot(async (url) => { if (!online) throw new TypeError('Failed to fetch'); return quiet(url); });
  let t = Date.now();
  for (let i = 0; i < 180; i++) { t += MIN; w.at(t); await w.fire('onAlarm', { name: 'poll' }); await tick(0); }
  const lastPollOffline = w.data.lastPoll || 0;
  const worst = Math.max(...Object.values(w.data.sourceState || {}).map((s) => s.nextAt - t));
  w.done();
  assert.ok(worst <= 5 * MIN, `worst wait after reconnecting: ${Math.round(worst / MIN)} min`);
  assert.equal(w.data.syncStatus.state, 'offline');
  assert.equal(lastPollOffline, 0, '"updated now" must not be claimed when nothing was fetched');
});

test('pressing Refresh respects a server that said "slow down"', async () => {
  const w = await boot(async (url) => /tldr/.test(url) ? { status: 429, headers: { 'retry-after': '3600' } } : quiet(url));
  await w.message({ type: 'refresh' });
  await w.message({ type: 'refresh' });
  assert.equal(w.calls.filter((c) => /tldr/.test(c.url)).length, 1);
});

test('a failing message handler still answers (buttons never hang)', async () => {
  const w = await boot(async (url) => quiet(url));
  w.chrome.runtime.openOptionsPage = async () => { throw new Error('boom'); };
  const r = await Promise.race([w.message({ type: 'openOptions' }), tick(200).then(() => 'HUNG')]);
  assert.notEqual(r, 'HUNG');
});

test('official launch notifies even when the press reported it first', async () => {
  const now = Date.now();
  let posted = false;
  const w = await boot(async (url) => {
    if (/techcrunch/.test(url)) return { body: rss([{ title: 'OpenAI launches GPT-7 Nova model today', url: 'https://techcrunch.com/1', ts: now }]) };
    if (/openai\.com\/news/.test(url) && posted) return { body: rss([{ title: 'Introducing GPT-7 Nova', url: 'https://openai.com/nova', ts: now }]) };
    return quiet(url);
  });
  await w.message({ type: 'refresh' });
  posted = true;
  w.at(now + 10 * MIN); await w.alarm(); w.at(now + 20 * MIN); await w.alarm(); w.done();
  const hits = w.notifications.filter((x) => /GPT-7 Nova/.test(x.message));
  assert.equal(hits.length, 1, 'exactly one notification');
  assert.match(hits[0].title, /OpenAI/);
});

test('"degraded" turning into a named incident is one outage, not "Back to normal" + a new outage', async () => {
  const now = Date.now();
  const degraded = { status: { indicator: 'minor', description: 'Degraded' }, components: [{ name: 'claude.ai', status: 'degraded_performance' }] };
  const incident = { ...degraded, incidents: [{ id: 'i1', name: 'Elevated errors', impact: 'major', status: 'investigating', created_at: new Date(now).toISOString() }] };
  let body = { status: { indicator: 'none' }, components: [] };
  const w = await boot(async (url) => /status\.claude/.test(url) ? { body: JSON.stringify(body) } : quiet(url));
  await w.message({ type: 'refresh' });
  const step = async (b, m) => { body = b; w.at(now + m * MIN); await w.alarm(); };
  await step(degraded, 5); await step(incident, 10); await step(degraded, 15); 
  assert.deepEqual(w.notifications.map((x) => x.title.replace(/^\S+ /, '')), ['Outage']);
  assert.equal(w.data.items.filter((i) => i.sourceId === 'status-claude').length, 1);
  await step({ status: { indicator: 'none' }, components: [] }, 20); w.done();
  assert.match(w.notifications.at(-1).title, /Back to normal/);
});

test('the Claude API key is moved out of the settings every web page reads', async () => {
  const w = await boot(async (url) => quiet(url), { settings: { claudeApiKey: 'test-key', sound: true } });
  await w.fire('onInstalled', { reason: 'update' }); await tick();
  assert.equal(w.data.settings.claudeApiKey, undefined);
  assert.equal(w.data['secret.claudeApiKey'], 'test-key');
  assert.equal(w.data.settings.sound, true);
});

test('an update re-reads every feed with the new parser rules (no stale 304s)', async () => {
  const w = await boot(async (url, h) => h['If-None-Match'] ? { status: 304 } : quiet(url), { sourceState: { openai: { etag: 'v1', seeded: true, nextAt: 0 } } });
  await w.fire('onInstalled', { reason: 'update' }); await tick(60);
  assert.equal(w.calls.find((c) => /openai\.com\/news/.test(c.url)).headers['If-None-Match'], undefined);
});

// ---------- the card's hand-kept copies ----------
test('the floating card (which cannot import modules) has not drifted from the shared config', async () => {
  const { readFileSync } = await import('node:fs');
  const { CATEGORIES } = await import('../src/shared/config.js');
  const { ICONS } = await import('../src/shared/icons.js');
  const w = readFileSync(new URL('../src/content/widget.js', import.meta.url), 'utf8');
  for (const [key, c] of Object.entries(CATEGORIES)) {
    assert.match(w, new RegExp(`${key}:\\s+\\{ label: '${c.label}' \\}`), `label of ${key}`);
    assert.ok(w.includes(ICONS[key].match(/ d="([^"]+)"/)[1]), `icon of ${key}`);
  }
  assert.ok(w.includes(`${SOURCES.length} AI sources`), 'source count in the loading text');
  const { COMPANIES, TOPICS } = await import('../src/shared/config.js');
  const { FACES } = await import('../src/shared/face.js');
  for (const [k, c] of Object.entries(COMPANIES)) assert.ok(w.includes(`${k}: '${c.label}'`), `company ${k}`);
  for (const [k, l] of Object.entries(TOPICS)) assert.ok(w.includes(`${k}: '${l}'`), `topic ${k}`);
  for (const [k, f] of Object.entries(FACES)) assert.ok(w.includes(f), `face ${k}`);
});

test('scheduled polls still use caching: unchanged feeds are asked "anything new?" and keep their items', async () => {
  const now = Date.now();
  const w = await boot(async (url, h) => /openai\.com\/news/.test(url)
    ? (h['If-None-Match'] === 'v1' ? { status: 304 } : { body: rss([{ title: 'Launch day', url: 'https://openai.com/l', ts: now }]), headers: { etag: 'v1' } }) : quiet(url));
  await w.message({ type: 'refresh' });
  await w.message({ type: 'refresh' });
  const asked = () => w.calls.filter((c) => /openai\.com\/news/.test(c.url));
  assert.equal(asked().length, 1, 'a second Refresh click seconds later does not re-fetch');
  w.at(now + 6 * MIN); await w.alarm(); w.done();
  assert.equal(asked().length, 2);
  assert.equal(asked()[1].headers['If-None-Match'], 'v1');
  assert.equal(w.data.sourceState.openai.notModified, true);
  assert.equal(w.data.items.length, 1);
});

test('the toolbar shows Boop\'s mood and counts only news for you', async () => {
  const now = Date.now();
  const w = await boot(async (url) => quiet(url));
  const item = (id, title, o = {}) => ({ id, sourceId: 'verge', source: 'The Verge', trust: 'press', category: 'breaking', title, url: 'https://x.test/' + id, ts: now, firstSeen: now, ...o });
  const settle = () => new Promise((r) => setTimeout(r, 30));
  const { settings } = w.data;
  await w.chrome.storage.local.set({ items: [item('a', 'Claude news'), item('b', 'Other news')], 'ui.lastSeenAt': now - 1000 }); await settle();
  assert.equal(w.badge.text, '2'); assert.match(w.badge.icon, /curious/);
  await w.chrome.storage.local.set({ settings: { ...settings, follows: { companies: ['anthropic'], topics: ['launch'] } } }); await settle();
  assert.ok(Number(w.badge.text) <= 2); assert.equal(w.data.feed.forYou[0].id, 'a');
  await w.chrome.storage.local.set({ items: [item('c', 'Big launch', { category: 'launch' })] }); await settle();
  assert.match(w.badge.icon, /excited/);
  await w.chrome.storage.local.set({ items: [item('d', 'Claude: down', { category: 'outage', status: 'active' })] }); await settle();
  assert.match(w.badge.icon, /curious/);              // calm, never sad; the red "!" carries the bad news
  await w.chrome.storage.local.set({ items: [item('e', 'Old', { seed: true })] }); await settle();
  assert.match(w.badge.icon, /sleepy/); assert.equal(w.badge.text, '');
  w.done();
});

test('notifications are opt-in: a fresh install never sends one, and updating keeps your choice', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/shared/config.js');
  assert.equal(DEFAULT_SETTINGS.notifications, false);
  const now = Date.now(); let posts = [];
  const route = async (url) => (/openai\.com\/news/.test(url) ? { body: rss(posts) } : quiet(url));
  for (const [on, expected] of [[false, 0], [true, 1]]) {
    posts = [{ title: 'Old post', url: 'https://openai.com/old', ts: now - 60 * MIN }];
    const w = await boot(route, { settings: { notifications: on } });
    await w.message({ type: 'refresh' });
    posts = [{ title: 'Introducing something huge', url: 'https://openai.com/huge', ts: now }, ...posts];
    w.at(now + 6 * MIN); await w.alarm(); w.done();
    assert.equal(w.notifications.length, expected, `notifications ${on ? 'on' : 'off'}`);
  }
});

test('the manifest asks for nothing it does not use', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const root = new URL('../', import.meta.url);
  const m = JSON.parse(readFileSync(new URL('manifest.json', root), 'utf8'));
  const code = readdirSync(new URL('src/', root), { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => readFileSync(new URL('src/' + f, root), 'utf8')).join('\n');
  assert.deepEqual(m.permissions.toSorted(), ['alarms', 'notifications', 'storage']);
  for (const p of m.permissions) assert.ok(code.includes(`chrome.${p}.`), `${p} is used`);
  for (const h of m.host_permissions) assert.ok(code.includes(new URL(h.replace('*', '')).host), `${h} is used`);
  assert.ok(m.description.length <= 132);
  assert.doesNotMatch(code, /\beval\(|new Function|importScripts/);
});
