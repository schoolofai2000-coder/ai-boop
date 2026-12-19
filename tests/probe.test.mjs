// Regression probes for bugs found in review. Each test describes the failure it guards against.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStatus } from '../src/background/sources.js';
import { mergeItems, resolveOutages } from '../src/background/store.js';
import { SOURCES } from '../src/shared/config.js';
import { createChromeMock } from './chrome-mock.mjs';

const src = (id) => SOURCES.find((s) => s.id === id);
const now = Date.parse('2026-12-12T18:00:00Z');

test('BUG 1: re-fetching a promoted story must not overwrite the official headline', () => {
  const hn = { id: 'hn:1', sourceId: 'hn', source: 'Hacker News', category: 'trending', title: 'GPT-6.3 Astra is out (discussion)', url: 'https://openai.com/index/astra', ts: now, meta: '100 pts' };
  const official = { id: 'openai:1', sourceId: 'openai', source: 'OpenAI', category: 'launch', title: 'Introducing GPT-6.3 Astra', url: 'https://openai.com/index/astra/', ts: now };
  let { items } = mergeItems([], [hn], now);
  ({ items } = mergeItems(items, [official], now));
  // Next Hacker News poll returns the same HN story with more points.
  ({ items } = mergeItems(items, [{ ...hn, meta: '400 pts', score: 400 }], now + 300e3));
  assert.equal(items[0].source, 'OpenAI');
  assert.equal(items[0].title, 'Introducing GPT-6.3 Astra', 'headline must stay the official one');
});

test('BUG 2: an outage lasting past midnight UTC must not "resolve" and re-open', () => {
  const json = { status: { indicator: 'minor', description: 'Degraded' }, components: [{ name: 'ChatGPT', status: 'degraded_performance' }] };
  const before = parseStatus(src('status-openai'), json, Date.parse('2026-12-12T23:58:00Z'));
  const after = parseStatus(src('status-openai'), json, Date.parse('2026-12-13T00:02:00Z'));
  assert.equal(before[0].id, after[0].id, 'same ongoing outage must keep its id');
});

test('BUG 3: an outage spreading to more components is still the same outage', () => {
  const one = { status: { indicator: 'minor' }, components: [{ name: 'ChatGPT', status: 'degraded_performance' }] };
  const two = { status: { indicator: 'major' }, components: [{ name: 'ChatGPT', status: 'partial_outage' }, { name: 'API', status: 'degraded_performance' }] };
  assert.equal(parseStatus(src('status-openai'), one, now)[0].id, parseStatus(src('status-openai'), two, now + 60e3)[0].id);
});

test('BUG 4: a new outage after an old one resolved must appear as a NEW item', () => {
  const json = { status: { indicator: 'minor' }, components: [{ name: 'ChatGPT', status: 'degraded_performance' }] };
  let { items } = mergeItems([], parseStatus(src('status-openai'), json, now), now);
  ({ items } = resolveOutages(items, 'status-openai', [], now + 3600e3));
  const later = now + 2 * 86400e3;
  const r = mergeItems(items, parseStatus(src('status-openai'), json, later), later);
  assert.equal(r.added.length, 1, 'recurrence must be reported as new (badge + notification)');
});

test('BUG 5: service worker should not rewrite unchanged items on every poll', async () => {
  const m = createChromeMock();
  globalThis.chrome = m.chrome;
  let itemWrites = 0;
  const realSet = m.chrome.storage.local.set;
  m.chrome.storage.local.set = async (obj) => { if ('items' in obj) itemWrites++; return realSet(obj); };
  globalThis.fetch = async () => new Response(JSON.stringify({ status: { indicator: 'none' }, components: [], incidents: [] }), { status: 200 });
  await import('../src/background/service-worker.js?probe5');
  const send = (msg) => new Promise((r) => m.fire('onMessage', msg, {}, r));
  await m.fire('onInstalled', { reason: 'update' });
  await send({ type: 'refresh' });
  const afterFirst = itemWrites;
  await send({ type: 'refresh' });
  await send({ type: 'refresh' });
  assert.equal(itemWrites, afterFirst, 'identical polls must not rewrite items (every write is broadcast to every tab)');
});
