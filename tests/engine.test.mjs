import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFeed } from '../src/background/rss.js';
import { parseSource, parseStatus } from '../src/background/sources.js';
import { mergeItems, resolveOutages, pruneItems, nextDelayMin } from '../src/background/store.js';
import { titleSimilarity, canonicalUrl, timeAgo, sameStory } from '../src/shared/util.js';
import { SOURCES } from '../src/shared/config.js';

const now = Date.parse('2026-12-12T00:00:00Z');
const src = (id) => SOURCES.find((s) => s.id === id);

test('parses RSS 2.0 with CDATA and entities', () => {
  const xml = `<rss><channel><item><title><![CDATA[GPT &amp; friends]]></title><link>https://openai.com/a</link><pubDate>Fri, 11 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>`;
  const [e] = parseFeed(xml);
  assert.equal(e.title, 'GPT & friends');
  assert.equal(e.url, 'https://openai.com/a');
  assert.equal(e.ts, Date.parse('2026-12-11T10:00:00Z'));
});

test('parses Atom with alternate links', () => {
  const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title type="html"><![CDATA[Gemini ships]]></title><link rel="alternate" type="text/html" href="https://theverge.com/x"/><published>2026-12-11T14:00:00-05:00</published></entry></feed>`;
  const [e] = parseFeed(xml);
  assert.equal(e.url, 'https://theverge.com/x');
  assert.equal(e.title, 'Gemini ships');
});

test('Google News splits the publisher out of the headline', () => {
  const xml = `<rss><item><title>OpenAI launches X - Reuters</title><link>https://news.google.com/a</link><pubDate>Fri, 11 Dec 2026 20:00:00 GMT</pubDate></item></rss>`;
  const [it] = parseSource(src('gnews'), xml, now);
  assert.equal(it.title, 'OpenAI launches X');
  assert.equal(it.source, 'Reuters');
});

test('Google News posts by an AI lab count as official launches', () => {
  const xml = `<rss><item><title>Introducing GPT-6.3 Astra - OpenAI</title><link>https://news.google.com/a</link><pubDate>Fri, 11 Dec 2026 20:00:00 GMT</pubDate></item></rss>`;
  const [it] = parseSource(src('gnews'), xml, now);
  assert.equal(it.category, 'launch');
  assert.equal(it.source, 'OpenAI');
});

test('RSS drops items older than the source window', () => {
  const xml = `<rss><item><title>Old</title><link>https://x/1</link><pubDate>Fri, 01 Jan 2021 00:00:00 GMT</pubDate></item></rss>`;
  assert.equal(parseSource(src('techcrunch'), xml, now).length, 0);
});

test('Hacker News keeps AI stories only, flags HOT', () => {
  const json = { hits: [
    { objectID: '1', title: 'Show HN: my sourdough', points: 900, created_at_i: now / 1000 },
    { objectID: '2', title: 'Claude gets a new model', points: 640, num_comments: 200, created_at_i: now / 1000 },
  ] };
  const items = parseSource(src('hn'), json, now);
  assert.equal(items.length, 1);
  assert.equal(items[0].hot, true);
  assert.match(items[0].meta, /640 pts/);
});

test('status page: incidents become active outages; Copilot filter applies', () => {
  const json = { status: { indicator: 'minor' }, incidents: [
    { id: 'i1', name: 'Elevated errors on Copilot', status: 'investigating', impact: 'minor', created_at: '2026-12-11T23:00:00Z' },
    { id: 'i2', name: 'Actions delays', status: 'investigating', impact: 'minor', created_at: '2026-12-11T23:00:00Z' },
  ] };
  const items = parseStatus(src('status-github'), json, now);
  assert.equal(items.length, 1);
  assert.match(items[0].title, /Copilot/);
  assert.equal(items[0].status, 'active');
});

test('status page without incidents falls back to degraded components', () => {
  const json = { status: { indicator: 'minor', description: 'Partially Degraded Service' }, components: [{ name: 'ChatGPT', status: 'degraded_performance' }, { name: 'API', status: 'operational' }] };
  const items = parseStatus(src('status-openai'), json, now);
  assert.equal(items.length, 1);
  assert.match(items[0].meta, /ChatGPT/);
  assert.equal(parseStatus(src('status-openai'), { status: { indicator: 'none' }, components: [] }, now).length, 0);
});

test('merge de-duplicates the same story across sources and promotes the official one', () => {
  const hn = { id: 'hn:1', sourceId: 'hn', source: 'Hacker News', category: 'trending', title: 'Introducing GPT-6.3 Astra', url: 'https://openai.com/index/introducing-gpt-6-3-astra/', ts: now, meta: '184 pts' };
  const official = { id: 'openai:1', sourceId: 'openai', source: 'OpenAI', category: 'launch', title: 'Introducing GPT-6.3 Astra', url: 'https://openai.com/index/introducing-gpt-6-3-astra', ts: now - 1000 };
  let { items, added } = mergeItems([], [hn], now);
  assert.equal(added.length, 1);
  ({ items, added } = mergeItems(items, [official], now + 1));
  assert.equal(added.length, 0, 'duplicate must not count as new');
  assert.equal(items.length, 1);
  assert.equal(items[0].category, 'launch');
  assert.equal(items[0].source, 'OpenAI');
  assert.deepEqual(items[0].alsoOn, ['Hacker News']);
  assert.equal(items[0].meta, '184 pts');
  // Re-fetching the alias later is recognized, not re-added.
  ({ added } = mergeItems(items, [official], now + 2));
  assert.equal(added.length, 0);
});

test('similar headlines from different outlets merge', () => {
  assert.ok(titleSimilarity('OpenAI releases GPT-6.3 Astra with video understanding', 'OpenAI GPT-6.3 Astra released with video understanding') > 0.55);
  assert.ok(titleSimilarity('OpenAI releases GPT-6.3', 'Nvidia earnings beat expectations') < 0.2);
  assert.ok(sameStory('OpenAI says GPT-6.3 Astra now natively understands video and audio', 'OpenAI launches GPT-6.3 Astra with persistent mode'));
  assert.ok(!sameStory('How Mozilla used GPT-6 Cyber to find 146 Firefox bugs', 'Nvidia earnings beat expectations'));
  assert.ok(!sameStory('Qwen4 tops leaderboard', 'Why I quit my job'));
});

test('stories from different outlets inside one aggregator feed merge', () => {
  const a = { id: 'gnews:1', sourceId: 'gnews', source: 'The Mac Observer', category: 'breaking', title: 'OpenAI Releases GPT-6.3 Astra With New Persistent Mode', url: 'https://news.google.com/1', ts: now };
  const b = { id: 'gnews:2', sourceId: 'gnews', source: 'VentureBeat', category: 'breaking', title: 'OpenAI launches GPT-6.3 Astra with native audio-video perception', url: 'https://news.google.com/2', ts: now };
  const { items } = mergeItems([], [a, b], now);
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].alsoOn, ['VentureBeat']);
});

test('seed fetch stores items without marking them new', () => {
  const { items } = mergeItems([], [{ id: 'a', sourceId: 's', title: 't', url: 'https://x', ts: now, category: 'breaking' }], now, { seed: true });
  assert.equal(items[0].seed, true);
});

test('outages resolve when they disappear', () => {
  const items = [{ id: 'status-claude:x', sourceId: 'status-claude', status: 'active', title: 'Claude: errors', ts: now, firstSeen: now }];
  const r = resolveOutages(items, 'status-claude', [], now + 60e3);
  assert.equal(r.items[0].status, 'resolved');
  assert.equal(r.resolved.length, 1);
});

test('prune enforces retention and cap; backoff grows and caps', () => {
  const old = { id: 'o', ts: now - 30 * 86400e3, firstSeen: now - 30 * 86400e3 };
  const fresh = { id: 'f', ts: now, firstSeen: now };
  assert.deepEqual(pruneItems([old, fresh], now).map((i) => i.id), ['f']);
  assert.equal(nextDelayMin(5, 0), 5);
  assert.equal(nextDelayMin(5, 3), 40);
  assert.equal(nextDelayMin(5, 20), 360);
});

test('stale notice-level incidents are ignored, real ones kept', () => {
  const json = { incidents: [
    { id: 'old', name: 'Connectors unavailable', status: 'monitoring', impact: 'none', created_at: new Date(now - 7 * 86400e3).toISOString() },
    { id: 'real', name: 'Elevated errors', status: 'investigating', impact: 'minor', created_at: new Date(now - 7 * 86400e3).toISOString() },
  ] };
  assert.deepEqual(parseStatus(src('status-claude'), json, now).map((i) => i.title), ['Claude: Elevated errors']);
});

test('trending items cannot outrank fresh news', async () => {
  const { sortKey } = await import('../src/background/store.js');
  const repo = { rankTs: now, ts: now - 7 * 86400e3 };
  const news = { ts: now - 3600e3 };
  assert.ok(sortKey(news) > sortKey(repo));
});

test('utils', () => {
  assert.equal(canonicalUrl('https://www.Example.com/a/?x=1#y'), 'example.com/a');
  assert.equal(timeAgo(now - 5 * 60e3, now), '5m');
});
