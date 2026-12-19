// v2.0: personal ranking, unread rules and moods.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildFeed, companiesIn, reasonFor } from '../src/background/feed.js';
import { moodOf, unreadItems } from '../src/shared/view.js';

const now = Date.parse('2026-12-12T12:00:00Z'), H = 3600e3;
let n = 0;
const it = (title, o = {}) => ({ id: `i${++n}`, title, category: 'breaking', source: `S${n}`, trust: 'press', ts: now - H, firstSeen: now, ...o });
const who = (title, o) => companiesIn(it(title, o));

test('headlines are matched to the right company, and look-alike words are not', () => {
  assert.deepEqual(who('ChatGPT gets a new voice'), ['openai']);
  assert.deepEqual(who('Introducing GPT-6.3 Astra'), ['openai']);
  assert.deepEqual(who('Claude can now draw'), ['anthropic']);
  assert.deepEqual(who('Qwen4-35B is trending on Hugging Face'), ['qwen']);
  assert.deepEqual(who('Meta releases Llama 5'), ['meta']);
  assert.deepEqual(who('Meta-Learning for robots'), []);
  assert.deepEqual(who('Meta Learning revisited'), []);
  assert.deepEqual(who('A survey of XAI methods'), []);
  assert.deepEqual(who('xAI raises money'), ['xai']);
  assert.deepEqual(who('Easing power grid congestion', { source: 'Google DeepMind', trust: 'official' }), ['google']);
  assert.deepEqual(who('Something unrelated', { source: 'Google News' }), []);
});

test('every "For you" story says why it is there', () => {
  const f = { companies: ['anthropic'], topics: ['opensource'] };
  assert.equal(reasonFor(it('Claude update'), f), 'Because you follow Anthropic');
  assert.equal(reasonFor(it('x/y', { category: 'opensource' }), f), 'Because you follow open source');
  assert.equal(reasonFor(it('Nvidia news'), f), '');
});

test('following things narrows the list; a quiet day is filled with big stories', () => {
  const items = [it('Claude update'), ...Array.from({ length: 10 }, (_, i) => it(`Other ${i}`))];
  const feed = buildFeed(items, { follows: { companies: ['anthropic'], topics: [] } }, now);
  assert.equal(feed.personal, true);
  assert.equal(feed.forYou[0].why, 'Because you follow Anthropic');
  assert.equal(feed.forYou.length, 5);
  assert.ok(feed.forYou.slice(1).every((f) => f.why === 'Big story today'));
  assert.equal(new Set(feed.forYou.map((f) => f.id)).size, 5);
});

test('"Catch me up" tells varied stories, biggest first, nothing old or resolved', () => {
  const big = it('GPT-7 launch', { category: 'launch', trust: 'official', hot: true, alsoOn: ['a', 'b', 'c'] });
  const launches = Array.from({ length: 8 }, (_, i) => it(`Launch ${i}`, { category: 'launch', trust: 'official', source: 'OpenAI' }));
  const old = it('Old', { category: 'launch', ts: now - 80 * H }), fixed = it('Down', { category: 'outage', status: 'resolved' });
  const { top } = buildFeed([...launches, it('Paper', { category: 'research' }), it('Repo', { category: 'opensource' }), it('News'), old, fixed, big], {}, now);
  assert.equal(top[0].id, big.id);
  const ids = top.map((t) => t.id);
  assert.ok(!ids.includes(old.id) && !ids.includes(fixed.id));
  assert.ok(ids.slice(0, 5).filter((id) => launches.some((l) => l.id === id)).length <= 3, 'one source must not fill the top 5');
});

test('an ongoing outage always leads', () => {
  const down = it('Claude: errors', { category: 'outage', status: 'active', ts: now - 100 * H });
  assert.equal(buildFeed([it('A', { category: 'launch', hot: true }), down], {}, now).top[0].id, down.id);
});

test('ranking is stable from minute to minute', () => {
  const items = Array.from({ length: 30 }, (_, i) => it(`N ${i}`, { ts: now - i * 7 * 60e3 - 60e3 }));
  assert.deepEqual(buildFeed(items, {}, now), buildFeed(items, {}, now + 30e3));
});

test('the unread count only counts news for you once you follow something', () => {
  const items = [it('Claude update'), ...Array.from({ length: 9 }, (_, i) => it(`Claude story ${i}`)), it('Cooking', { seed: true }), ...Array.from({ length: 9 }, (_, i) => it(`Other ${i}`))];
  assert.equal(unreadItems(items, buildFeed(items, {}, now), 0).length, 19);
  assert.equal(unreadItems(items, buildFeed(items, { follows: { companies: ['anthropic'] } }, now), 0).length, 10);
});

test('Boop\'s moods', () => {
  const down = it('x', { status: 'active', category: 'outage' }), launch = it('l', { category: 'launch' }), news = it('n');
  assert.equal(moodOf([news], []), 'sleepy');
  assert.equal(moodOf([news], [news]), 'curious');
  assert.equal(moodOf([news, launch], [news, launch]), 'excited');
  assert.equal(moodOf([down, launch], [launch]), 'curious');
});
