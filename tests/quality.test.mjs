// The four promises: fresh (≤5 min), nothing stale shown as new, no duplicates, nothing unverified.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SOURCES, LIMITS } from '../src/shared/config.js';
import { parseSource, classify } from '../src/background/sources.js';
import { mergeItems, compactItems, pruneItems } from '../src/background/store.js';
import { createChromeMock } from './chrome-mock.mjs';

const now = Date.parse('2026-12-12T06:00:00Z');
const H = 3600e3;
const src = (id) => SOURCES.find((s) => s.id === id);
const gnewsXml = (rows) => `<rss><channel>${rows.map(([title, pub, hoursAgo = 1], i) =>
  `<item><title>${title} - ${pub}</title><link>https://news.google.com/rss/articles/x${i}${pub.length}</link><pubDate>${new Date(now - hoursAgo * H).toUTCString()}</pubDate><description></description></item>`).join('')}</channel></rss>`;
const item = (o) => ({ id: o.id, sourceId: o.sourceId || o.id.split(':')[0], source: o.source, category: o.category || 'breaking', trust: o.trust || 'press', title: o.title, url: o.url || `https://x.test/${o.id}`, ts: o.ts ?? now - H });

// ---------- 1. Freshness ----------
test('FRESH: every source is checked at least every 5 minutes, outages every 2', () => {
  for (const s of SOURCES) assert.ok(s.ttlMin <= LIMITS.maxTtlMin, `${s.id} polls every ${s.ttlMin} min`);
  for (const s of SOURCES.filter((x) => x.category === 'outage')) assert.ok(s.ttlMin <= 2, s.id);
  for (const s of SOURCES) assert.ok(s.maxAgeHours === undefined || s.maxAgeHours <= LIMITS.retentionDays * 24, `${s.id} window outlives storage`);
});

test('FRESH: a 5-min source is due again on the 5-min alarm even if the alarm fires a bit early, and 429 honours Retry-After', async () => {
  const m = createChromeMock();
  globalThis.chrome = m.chrome;
  let clock = now, calls = 0, mode = 'ok';
  const realNow = Date.now; Date.now = () => clock;
  globalThis.fetch = async (url) => {
    calls++;
    if (mode === '429') return new Response('', { status: 429, headers: { 'retry-after': '1200' } });
    return new Response(JSON.stringify({ status: { indicator: 'none' }, components: [], incidents: [] }), { status: 200 });
  };
  try {
    await import('../src/background/service-worker.js?fresh');
    const send = (msg) => new Promise((r) => m.fire('onMessage', msg, {}, r));
    // Only one status source enabled, so call counts are easy to read.
    await m.chrome.storage.local.set({ settings: { disabledSources: SOURCES.filter((s) => s.id !== 'status-claude').map((s) => s.id) } });
    await send({ type: 'refresh' });
    const first = calls;
    clock += 2 * 60e3 - 3000;                       // alarm fires 3 s "early"
    await m.fire('onAlarm', { name: 'poll' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(calls, first + 1, 'status page polled again on the 2-min alarm');
    mode = '429';
    clock += 2 * 60e3;
    await m.fire('onAlarm', { name: 'poll' });
    await new Promise((r) => setTimeout(r, 20));
    const { sourceState } = await m.chrome.storage.local.get('sourceState');
    assert.ok(sourceState['status-claude'].nextAt >= clock + 1200e3, 'waits the 20 minutes the server asked for');
  } finally { Date.now = realNow; }
});

// ---------- 2. Nothing stale shown as new ----------
test('STALE: an old post discovered now is stored quietly (no NEW, no badge, no notification)', () => {
  const old = item({ id: 'openai:old', source: 'OpenAI', category: 'launch', trust: 'official', title: 'A post from three days ago', ts: now - 72 * H });
  const fresh = item({ id: 'openai:new', source: 'OpenAI', category: 'launch', trust: 'official', title: 'Brand new launch today', ts: now - 2 * H });
  const { items, added } = mergeItems([], [old, fresh], now, { seed: false });
  assert.equal(items.find((i) => i.id === 'openai:old').seed, true);
  assert.equal(items.find((i) => i.id === 'openai:new').seed, undefined);
  assert.equal(added.filter((i) => !i.seed).length, 1);
});

test('STALE: a pruned item that the feed still lists never comes back as new', () => {
  const a = item({ id: 'hf-blog:a', source: 'Hugging Face', title: 'Eight day old post', ts: now - 8 * 24 * H });
  let { items } = mergeItems([], [a], now - 7 * 24 * H, { seed: true });
  items = pruneItems(items, now);
  assert.equal(items.length, 0, 'pruned by publish date');
  const r = mergeItems(items, [a], now, { seed: false });
  assert.equal(r.added[0].seed, true, 're-fetched old item is quiet');
});

test('STALE: old models/Spaces that are trending again are not shown as new things', () => {
  const json = [
    { id: 'old/model', createdAt: '2026-08-01T00:00:00Z', likes: 9000 },
    { id: 'new/model', createdAt: '2026-12-10T00:00:00Z', likes: 50 },
  ];
  assert.deepEqual(parseSource(src('hf-models'), json, now).map((i) => i.url), ['https://huggingface.co/new/model']);
  assert.deepEqual(parseSource(src('hf-spaces'), json, now).map((i) => i.url), ['https://huggingface.co/spaces/new/model']);
});

// ---------- 3. No duplicates ----------
test('DUP: real duplicate pairs seen live are merged into one row', () => {
  const pairs = [
    [item({ id: 'deepmind:1', source: 'Google DeepMind', category: 'launch', trust: 'official', title: 'Nano Banana 3 brings precise creative control to your images' }),
     item({ id: 'google-ai:1', source: 'Google AI', category: 'launch', trust: 'official', title: 'Create and edit images in Search with Nano Banana 3, our best image model yet.' })],
    [item({ id: 'techcrunch:1', source: 'TechCrunch', title: 'Here is Jensen Huang’s plan to stop Nvidia chip diversion' }),
     item({ id: 'verge:1', source: 'The Verge', title: 'Jensen Huang says Nvidia will ‘retain ownership’ of AI cloud systems to combat chip smuggling' })],
    [item({ id: 'gnews:1', source: 'The Decoder', title: "Nearly every scenario in Anthropic's new paper ends in an AI explosion by 2029" }),
     item({ id: 'gnews:2', source: 'Reuters', title: 'Anthropic paper predicts AI explosion by 2029 in most scenarios' })],
  ];
  for (const [a, b] of pairs) assert.equal(mergeItems([], [a, b], now).items.length, 1, a.title);
});

test('DUP: the same post via Google News and the official feed is one row (same publisher name, different feeds)', () => {
  const feed = item({ id: 'openai:1', sourceId: 'openai', source: 'OpenAI', category: 'launch', trust: 'official', title: 'Introducing GPT-6.3 Astra', url: 'https://openai.com/index/astra' });
  const viaNews = item({ id: 'gnews:9', sourceId: 'gnews', source: 'OpenAI', category: 'launch', trust: 'official', title: 'Introducing GPT-6.3 Astra', url: 'https://news.google.com/rss/articles/abc' });
  assert.equal(mergeItems([], [feed, viaNews], now).items.length, 1);
});

test('DUP: different stories stay separate; template rows never fuzzy-merge', () => {
  const rows = [
    item({ id: 'techcrunch:2', source: 'TechCrunch', title: 'Nvidia has reduced CEO Jensen Huang’s salary to $1' }),
    item({ id: 'verge:2', source: 'The Verge', title: 'Jensen Huang says Nvidia will ‘retain ownership’ of AI cloud systems to combat chip smuggling' }),
    item({ id: 'hf-models:1', source: 'Hugging Face', category: 'opensource', trust: 'community', title: 'a/b is trending on Hugging Face' }),
    item({ id: 'hf-spaces:1', source: 'HF Spaces', category: 'opensource', trust: 'community', title: 'c/d — trending Space on Hugging Face' }),
    item({ id: 'vllm-releases:1', source: 'vLLM releases', category: 'tools', trust: 'official', title: 'vLLM v0.35.0rc1' }),
    item({ id: 'vllm-releases:2', source: 'vLLM releases', category: 'tools', trust: 'official', title: 'vLLM v0.35.0' }),
  ];
  assert.equal(mergeItems([], rows, now).items.length, rows.length);
});

test('DUP: duplicates already stored by an older version are folded together on update', () => {
  const stored = [
    { ...item({ id: 'verge:3', source: 'The Verge', title: 'GPT-6 is here: OpenAI unveils its newest model' }), firstSeen: now - 2 * H },
    { ...item({ id: 'openai:3', source: 'OpenAI', category: 'launch', trust: 'official', title: 'OpenAI launches GPT 6' }), firstSeen: now - H },
  ];
  const out = compactItems(stored);
  assert.equal(out.length, 1);
  assert.equal(out[0].source, 'OpenAI', 'official copy becomes the headline');
  assert.deepEqual(out[0].alsoOn, ['The Verge']);
});

// ---------- 4. Nothing unverified ----------
test('VERIFIED: unknown outlets can only corroborate a story a trusted source reported', () => {
  const items = parseSource(src('gnews'), gnewsXml([
    ['Startup claims AGI achieved in garage', 'Crypto Briefing'],
    ['OpenAI ships GPT-6.3 Astra to all users', 'TradingView'],
    ['OpenAI ships GPT-6.3 Astra to everyone', 'Reuters'],
  ]), now);
  assert.deepEqual(items.map((i) => i.trust), ['unverified', 'unverified', 'press']);
  const merged = mergeItems([], items, now).items;
  assert.equal(merged.length, 1, 'the unverified-only story is dropped');
  assert.equal(merged[0].source, 'Reuters');
  assert.deepEqual(merged[0].alsoOn, ['TradingView']);
});

test('VERIFIED: official beats press as the headline; press beats community', () => {
  const hn = item({ id: 'hn:1', source: 'Hacker News', category: 'trending', trust: 'community', title: 'Claude Opus 6 released', url: 'https://www.anthropic.com/news/claude-opus-6' });
  const press = item({ id: 'verge:9', source: 'The Verge', title: 'Anthropic releases Claude Opus 6' });
  const official = item({ id: 'anthropic:9', source: 'Anthropic', category: 'launch', trust: 'official', title: 'Introducing Claude Opus 6', url: 'https://www.anthropic.com/news/claude-opus-6' });
  const [row] = mergeItems([], [hn, press, official], now).items;
  assert.equal(row.source, 'Anthropic');
  assert.deepEqual(row.alsoOn.sort(), ['Hacker News', 'The Verge']);
});

test('VERIFIED: rumors, leaks, "sources say" and question headlines are flagged; primary sources are exempt', () => {
  const flag = (title, trust = 'press') => !!classify({ title, trust }).unconfirmed;
  assert.equal(flag('DeepSeek weighs $250B IPO valuation, filing by early February, sources say', 'community'), true);
  assert.equal(flag('US govt and frontier AI labs plotting to kill off open-weight AI models?', 'community'), true);
  assert.equal(flag('OpenAI reportedly in talks to buy a chip startup'), true);
  assert.equal(flag('Leaked memo shows Gemini 4 launch date'), true);
  assert.equal(flag('OpenAI launches GPT-6.3 Astra'), false);
  assert.equal(flag('How much water and electricity does AI use?', 'official'), false);
  assert.equal(flag('Can Coding Agents Build Search Engines?', 'research'), false);
});

test('DUP: typographic hyphens ("GPT‑6.3" with U+2011) match "GPT-6.3"', () => {
  const a = item({ id: 'openai:7', source: 'OpenAI', category: 'launch', trust: 'official', title: 'Introducing GPT‑6.3 Astra' });
  const b = item({ id: 'gnews:7', source: 'VentureBeat', title: 'OpenAI launches GPT-6.3 Astra with native audio-video perception and 2x faster coding' });
  assert.equal(mergeItems([], [a, b], now).items.length, 1);
});

test('DUP: quantized/re-uploaded copies of a trending model are one row', () => {
  const day = '2026-12-10T00:00:00Z';
  const rows = parseSource(src('hf-models'), [
    { id: 'Qwen/Qwen4-35B-A3B', createdAt: day }, { id: 'unsloth/Qwen4-35B-A3B-GGUF', createdAt: day },
    { id: 'AtomicChat/Qwen4-35B-A3B-Uncensored-GGUF', createdAt: day }, { id: 'meta/Llama-5-8B', createdAt: day },
  ], now);
  assert.deepEqual(rows.map((r) => r.url.split('co/')[1]), ['Qwen/Qwen4-35B-A3B', 'meta/Llama-5-8B']);
  assert.match(rows[0].meta, /\+2 variants/);
});

test('DUP: a newsletter digest headline ("A 💻, B 📈, C") never swallows the stories it lists', () => {
  const digest = item({ id: 'tldr-ai:1', source: 'TLDR AI', category: 'curators', trust: 'curator', title: 'SpaceX Colossus 3 💻, Anthropic R&D accelerates 📈, Gemini Transcribe 1 🎙️' });
  const story = item({ id: 'hn:5', source: 'Hacker News', category: 'trending', trust: 'community', title: 'SpaceX Colossus 3 is now online' });
  assert.equal(mergeItems([], [digest, story], now).items.length, 2);
});
