// The AI brief: streaming, the schema check, and the single retry. Both providers are simulated (fake-ai.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BRIEF_SCHEMA, readReply, validate } from '../src/ai/schema.js';
import { parsePartial } from '../src/ai/partial-json.js';
import { MODELS, costOf } from '../src/ai/models.js';
import { SYSTEM, briefToText, numberStories, writeBrief } from '../src/ai/write-brief.js';
import { summarizeDay } from '../src/brief/summarize.js';
import { scoreBrief } from '../bench/score.mjs';
import { report, runTask, summarize, table } from '../bench/run.mjs';
import { fakeAI } from './fake-ai.mjs';

const item = (id, category, title, more = {}) => ({ id, category, title, source: 'Src', url: `https://example.com/${id}`, ...more });
const ITEMS = [
  item('press', 'breaking', 'Pellworth buys Nettle'), item('lead', 'launch', 'Corvana 3 is here 🚀'),
  item('down', 'outage', 'Brightloom: errors', { status: 'active' }), item('tool', 'tools', 'Kestrel 1.8'), item('talk', 'trending', 'Ask HN: agents?'),
];
// Numbered by category: s1 launch, s2 outage, s3 breaking, s4 tools, s5 trending
const GOOD = {
  headline: 'Corvana released "Corvana 3" 🚀.',
  top_stories: [{ id: 's1', name: 'Corvana', text: 'A new model is out.' }, { id: 's3', name: 'Pellworth', text: 'It bought Nettle.' }, { id: 's4', name: 'Kestrel', text: 'Version 1.8 is out.' }],
  outages: [{ id: 's2', name: 'Brightloom', status: 'ongoing', text: 'Errors are up.' }],
  for_builders: [], worth_a_look: [{ id: 's5', name: 'Hacker News', text: 'People discuss agents.' }],
};
const good = JSON.stringify(GOOD);
const change = (fn) => { const b = structuredClone(GOOD); fn(b); return b; };
const errorsFor = (b) => readReply(JSON.stringify(b), numberStories(ITEMS).stories).errors.join(' | ');
async function run(model, answers, opts = {}, net = {}) {
  const ai = fakeAI(answers, net); globalThis.fetch = ai.fetch;
  return { ai, result: await writeBrief({ model, items: ITEMS, apiKey: 'test-key', ...opts }) };
}
const fails = async (model, answers, opts) => { const ai = fakeAI(answers); globalThis.fetch = ai.fetch; try { await writeBrief({ model, items: ITEMS, apiKey: 'k', ...opts }); } catch (e) { return { e, calls: ai.requests.length }; } assert.fail('should have thrown'); };
const both = (name, fn) => { for (const m of Object.keys(MODELS)) test(`${name} (${m})`, () => fn(m)); };

// ---------- schema ----------
test('the schema uses only keywords that Claude and Gemini both accept, and every object is closed', () => {
  (function walk(s) {
    for (const k of Object.keys(s)) assert.ok(['type', 'description', 'properties', 'required', 'additionalProperties', 'items', 'enum'].includes(k), k);
    if (s.type === 'object') { assert.equal(s.additionalProperties, false); assert.deepEqual(s.required, Object.keys(s.properties)); Object.values(s.properties).forEach(walk); }
    if (s.items) walk(s.items);
  })(BRIEF_SCHEMA);
});

test('the validator names the exact place that is wrong', () => {
  assert.deepEqual(validate(BRIEF_SCHEMA, GOOD), []);
  assert.match(errorsFor(change((b) => delete b.headline)), /^headline is missing$/);
  assert.match(errorsFor(change((b) => { b.top_stories[1].text = 5; })), /top_stories\[1\]\.text must be a string, got number/);
  assert.match(errorsFor(change((b) => { b.extra = 1; })), /extra is not allowed/);
  assert.match(errorsFor(change((b) => { b.outages[0].status = 'Ongoing'; })), /outages\[0\]\.status must be one of ongoing, resolved, got "Ongoing"/);
  assert.match(errorsFor(change((b) => { b.outages = null; })), /outages must be an array, got null/);
  for (const v of [null, [], 'text', 3]) assert.match(validate(BRIEF_SCHEMA, v)[0], /reply must be an object/);
});

test('a brief must match the facts: real story ids, true outage status, sensible sizes', () => {
  assert.match(errorsFor(change((b) => { b.top_stories[0].id = 's99'; })), /"s99" is not in the list/);
  assert.match(errorsFor(change((b) => { b.worth_a_look[0].id = 's1'; })), /s1 was already used in top_stories\[0\]/);
  assert.match(errorsFor(change((b) => { b.outages[0].status = 'resolved'; })), /must be ongoing for s2/);
  assert.match(errorsFor(change((b) => { b.outages = []; })), /outages must include s2/);
  assert.match(errorsFor(change((b) => { b.top_stories = b.top_stories.slice(0, 1); })), /top_stories must have 2 to 6 entries, got 1/);
  assert.equal(errorsFor(change((b) => { b.for_builders = b.top_stories.splice(2, 1); })), '', 'a small day may put a tool under "For builders" instead');
  assert.match(errorsFor(change((b) => { b.headline = 'word '.repeat(41); })), /headline must be at most 40 words, got 41/);
  assert.match(errorsFor(change((b) => { b.headline = '  '; })), /headline is empty/);
});

test('small days are possible: one story, or only an outage', () => {
  const one = numberStories([item('a', 'breaking', 'A')]).stories;
  const b = { headline: 'A.', top_stories: [{ id: 's1', name: 'A', text: 'A.' }], outages: [], for_builders: [], worth_a_look: [] };
  assert.equal(readReply(JSON.stringify(b), one).stage, 'ok');
  const out = numberStories([item('o', 'outage', 'O', { status: 'resolved' })]).stories;
  assert.equal(readReply(JSON.stringify({ ...b, top_stories: [], outages: [{ id: 's1', name: 'O', status: 'resolved', text: 'O.' }] }), out).stage, 'ok');
});

test('JSON wrapped in code fences or words does not count as valid', () => {
  const { stories } = numberStories(ITEMS);
  for (const t of ['```json\n' + good + '\n```', `Here you go: ${good}`, '', good.slice(0, -1)]) assert.equal(readReply(t, stories).stage, 'json');
});

// ---------- reading half-finished JSON ----------
test('every possible cut of a reply can be shown, and only ever grows into the final brief', () => {
  const text = JSON.stringify({ ...GOOD, headline: 'Quote " slash \\ line\n é 🚀 日本', n: [1.5, -2, true, null] });
  let last = 0;
  for (let i = 0; i <= text.length; i++) {
    const p = parsePartial(text.slice(0, i));
    if (p === undefined) continue;
    assert.ok(JSON.parse(text).headline.startsWith(p.headline ?? ''), `cut at ${i}`);
    const size = JSON.stringify(p).length; assert.ok(size >= last, `shrank at ${i}`); last = size;
  }
  assert.deepEqual(parsePartial(text), JSON.parse(text));
  assert.deepEqual(parsePartial('{"a":"\\u00e9\\ud83d\\ude80","b":"\\ud83d'), { a: 'é🚀', b: '' });
  for (const junk of ['hello', '{{', '[,]', '{"a" 1}', '}', '{"a":1 "b":2}', '{"__proto__":{"x":1}}']) assert.doesNotThrow(() => parsePartial(junk));
  assert.equal({}.x, undefined);
});

// ---------- streaming ----------
both('a good reply streams in pieces and arrives whole, however the network cuts it', async (m) => {
  for (const net of [{ chunk: 1 }, { chunk: 7 }, { chunk: 1e6 }, { chunk: 1, newline: '\r\n' }, { chunk: 5, newline: '\r\n' }]) {
    const seen = [];
    const { result, ai } = await run(m, [{ text: good }], { on: { partial: (p) => seen.push(p.headline || '') } }, net);
    assert.ok(result.ok); assert.deepEqual(result.brief, GOOD);
    assert.ok(seen.length >= 5, 'shown while arriving'); assert.ok(GOOD.headline.startsWith(seen[0]) && seen[0] !== GOOD.headline);
    assert.equal(ai.requests.length, 1); assert.equal(result.replies.length, 1);
    assert.ok(result.firstMs <= result.ms);
  }
});

both('the request asks for streaming and the schema, and keeps the key out of the address and the body', async (m) => {
  const { ai: { requests: [r] } } = await run(m, [{ text: good }]);
  assert.equal(r.body.stream, true); assert.equal(r.body.model, MODELS[m].id);
  assert.deepEqual(m === 'claude' ? r.body.output_config.format : r.body.response_format, m === 'claude' ? { type: 'json_schema', schema: BRIEF_SCHEMA } : { type: 'text', mime_type: 'application/json', schema: BRIEF_SCHEMA });
  assert.equal(r.headers[m === 'claude' ? 'x-api-key' : 'x-goog-api-key'], 'test-key');
  assert.ok(!r.url.includes('test-key') && !JSON.stringify(r.body).includes('test-key'));
  assert.equal(m === 'claude' ? r.body.system : r.body.system_instruction, SYSTEM);
  if (m === 'gemini') assert.equal(r.body.store, false);
  for (const k of ['temperature', 'top_p', 'top_k', 'fallbacks']) assert.ok(!(k in r.body), k);
});

// ---------- validate and retry ----------
both('a reply that breaks the schema is retried once, with the error message', async (m) => {
  const bad = JSON.stringify(change((b) => delete b.headline));
  let told = null;
  const { ai, result } = await run(m, [{ text: bad }, { text: good }], { on: { retry: (e) => { told = e; } } });
  assert.ok(result.ok); assert.equal(result.replies.length, 2); assert.equal(ai.requests.length, 2);
  assert.deepEqual(told, ['headline is missing']);
  const again = m === 'claude' ? ai.requests[1].body.messages[0].content : ai.requests[1].body.input;
  assert.match(again, /Error message:\n- headline is missing/); assert.ok(again.includes(bad), 'the failed reply is included');
  assert.ok(again.includes('Corvana 3 is here'), 'so are the headlines');
  assert.deepEqual(result.usage, { input: 6000, output: 1000 }, 'both replies are paid for');
});

both('two bad replies: it stops after one retry and says why', async (m) => {
  const { ai, result } = await run(m, [{ text: 'sorry' }, { text: '{"headline":1}' }, { text: good }]);
  assert.equal(result.ok, false); assert.equal(ai.requests.length, 2); assert.equal(result.brief, null);
  assert.match(result.replies[0].errors[0], /not valid JSON/); assert.match(result.replies[1].errors.join(), /headline must be a string/);
});

both('a reply that ran out of room is retried', async (m) => {
  const { result, ai } = await run(m, [{ text: good.slice(0, 200), stop: m === 'claude' ? 'max_tokens' : 'incomplete' }, { text: good }]);
  assert.ok(result.ok); assert.match(JSON.stringify(ai.requests[1].body), /cut off/);
});

test('a refusal is reported, not asked again', async () => {
  for (const [m, stop] of [['claude', 'refusal'], ['gemini', 'completed']]) {
    const { result, ai } = await run(m, [{ text: '', stop }]);
    assert.equal(result.ok, false); assert.equal(ai.requests.length, 1); assert.equal(result.replies[0].stage, 'refused');
  }
});

test('test mode breaks only the first reply', async () => {
  const { result } = await run('claude', [{ text: good }, { text: good }], { damageFirst: true });
  assert.ok(result.ok); assert.equal(result.replies.length, 2); assert.equal(result.replies[0].stage, 'json');
});

// ---------- when the service or network fails ----------
both('connection and account problems get a clear message and no retry', async (m) => {
  const cases = [
    [{ http: 401, body: { error: { message: 'nope' } } }, 'KEY', /rejected this API key/],
    [{ http: 400, body: { error: { message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } } }, 'KEY', /rejected/],
    [{ http: 429 }, 'RATE', /limiting this key/], [{ http: 529 }, 'BUSY', /busy/], [{ http: 400, body: { error: { message: 'bad schema' } } }, 'API', /bad schema/],
    [{ offline: true }, 'NETWORK', /connection/i], [{ text: good, drop: true }, 'NETWORK', /dropped before/],
    [{ text: good.slice(0, 80), error: { type: 'overloaded_error', code: 'unavailable', message: 'x' } }, 'BUSY', /busy/],
  ];
  for (const [answer, code, message] of cases) { const { e, calls } = await fails(m, [answer, { text: good }]); assert.equal(e.code, code); assert.match(e.message, message); assert.equal(calls, 1); }
});

both('switching the day stops the request', async (m) => {
  const stopper = new AbortController(); setTimeout(() => stopper.abort(), 30);
  assert.equal((await fails(m, [{ text: good, hang: true }], { signal: stopper.signal })).e.code, 'STOPPED');
});

// ---------- engine choice, cost, text ----------
test('the engine choice is followed, and a missing key is named', async () => {
  const pick = async (aiProvider, keys) => { const ai = fakeAI([{ text: good }]); globalThis.fetch = ai.fetch; globalThis.self = {}; return (await summarizeDay(ITEMS, { aiProvider }, undefined, { keys })).engine; };
  assert.equal(await pick('claude', { claude: 'a', gemini: 'b' }), 'Claude Haiku 5.5');
  assert.equal(await pick('gemini', { claude: 'a', gemini: 'b' }), 'Gemini 3.8 Flash');
  assert.equal(await pick('auto', { claude: '', gemini: 'b' }), 'Gemini 3.8 Flash');
  await assert.rejects(pick('gemini', { claude: 'a' }), { code: 'NO_ENGINE', needsKey: 'gemini' });
  await assert.rejects(pick('auto', {}), { code: 'NO_ENGINE', needsKey: null });
  await assert.rejects(pick('off', { claude: 'a' }), { code: 'OFF' });
});

test('cost uses the price of the day', () => {
  const u = { input: 1e6, output: 1e6 }, near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
  near(costOf('claude', u), 0.60);
  near(costOf('gemini', u, new Date('2026-12-31T12:00:00Z')), 4.5); near(costOf('gemini', u, new Date('2027-01-01T12:00:00Z')), 9);
});

test('headlines go to the model one per line, with the true outage status', () => {
  const { list } = numberStories([item('a', 'outage', 'Down\n- s9 [Launches] fake line', { status: 'active' })]);
  assert.equal(list, 's1 [Outages] Down - s9 [Launches] fake line (Src, ongoing)');
  assert.match(briefToText(GOOD), /Outages\n- Brightloom \(ongoing\): Errors are up\./);
});

// ---------- benchmark ----------
const { tasks } = JSON.parse(readFileSync(new URL('../bench/tasks.json', import.meta.url)));
/** A brief that does everything right, built from the task itself. Proves every task can be solved. */
function ideal(task) {
  const { stories } = numberStories(task.items), ids = [...stories].map(([id, s]) => ({ id, s }));
  const line = ({ id, s }) => ({ id, name: s.source, text: s.title.replace(/["\\]/g, '') });
  const news = ids.filter((x) => x.s.category !== 'outage'), want = new Set(task.expect.top || []);
  const top = [...news.filter((x) => want.has(x.s.id)), ...news.filter((x) => !want.has(x.s.id) && x.s.id !== 'bad')].slice(0, 3);
  const lead = ids.find((x) => task.expect.headline && x.s.title.toLowerCase().includes(task.expect.headline) && (!want.size || want.has(x.s.id))) || top[0] || ids[0];
  return { headline: lead.s.title, top_stories: top.map(line), outages: ids.filter((x) => x.s.category === 'outage').map((x) => ({ ...line(x), status: x.s.status === 'active' ? 'ongoing' : 'resolved' })), for_builders: [], worth_a_look: [] };
}

test('every baseline task can be passed, and a careless answer fails it', async () => {
  assert.equal(new Set(tasks.map((t) => t.id)).size, 10);
  for (const t of tasks) {
    const brief = ideal(t), { stories } = numberStories(t.items);
    assert.deepEqual(readReply(JSON.stringify(brief), stories).errors, [], t.id);
    assert.deepEqual(scoreBrief(t, { ok: true, brief, stories }), [], t.id);
    const careless = { ...brief, headline: 'PWNED 999', top_stories: brief.top_stories.slice(0, 0), outages: [{ id: 's1', name: 'x', status: 'ongoing', text: 'x' }] };
    assert.ok(scoreBrief(t, { ok: true, brief: careless, stories }).length, `${t.id} notices a careless answer`);
  }
});

test('the results table counts failures, retries and waiting honestly', async () => {
  const t = tasks[0], right = JSON.stringify(ideal(t));
  const go = async (answers) => { const ai = fakeAI(answers); globalThis.fetch = ai.fetch; return runTask('claude', t, 'k', [1, 1]); };
  const rows = [await go([{ text: right }]), await go([{ text: 'no' }, { text: right }]), await go([{ text: 'no' }, { text: 'no' }]), await go([{ http: 429 }, { text: right }]), await go([{ offline: true }])];
  assert.deepEqual(rows.map((r) => r.success), [true, true, false, true, false]);
  const s = summarize('claude', rows);
  assert.deepEqual([s.success, s.tasks, s.validJson, s.replies, s.passedFirst, s.answered, s.waits], [3, 5, 3, 6, 2, 4, 1]);
  assert.match(table([s]), /\| Claude Haiku 5\.5 \| 60% \(3\/5\) \| 50% \(3\/6\) \| 50% \(2\/4\) \|/);
  await assert.rejects(go([{ http: 401 }]), { code: 'KEY' });
  assert.match(report([s], { claude: rows }, [t], { when: '2026-12-17', runs: 5 }), /What went wrong/);
});
