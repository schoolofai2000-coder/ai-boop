// The agent: its four tools, the loop, the watches and the log. Gemini, GitHub and the status pages are simulated.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_QUERIES, askAgent } from '../src/agent/agent.js';
import { toMarkdown, toolPath } from '../src/agent/log.js';
import { TOOLS, declarations, runTool } from '../src/agent/tools.js';
import { MAX_WATCHES, checkWatches, describeWatch } from '../src/agent/watches.js';

const NOW = Date.now(), H = 3600e3, realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const story = (o) => ({ id: o.title, sourceId: 'openai', source: 'OpenAI', category: 'launch', url: 'https://example.com/a', ts: NOW - H, firstSeen: NOW - H, ...o });
const NEWS = [
  story({ title: 'Introducing a new ChatGPT model' }),
  story({ title: 'acme/turbo — fast LLM server', sourceId: 'github', source: 'GitHub', category: 'opensource', url: 'https://github.com/acme/turbo', score: 900, meta: '900 ★ · Rust' }),
  story({ title: 'zed/agent — small agent', sourceId: 'github', source: 'GitHub', category: 'opensource', url: 'https://github.com/zed/agent', score: 2500, meta: '2.5k ★ · Python' }),
  story({ title: 'Old Mistral story', ts: NOW - 5 * 24 * H }),
];
const REPO = { full_name: 'zed/agent', description: 'small agent', stargazers_count: 2600, forks_count: 12, open_issues_count: 3, language: 'Python', license: { spdx_id: 'MIT' }, created_at: new Date(NOW - 10 * 24 * H).toISOString(), pushed_at: new Date(NOW - H).toISOString(), html_url: 'https://github.com/zed/agent' };
const FINE = { status: { indicator: 'none', description: 'All Systems Operational' }, incidents: [], components: [] };
const BROKEN = { status: { indicator: 'major' }, components: [], incidents: [{ id: 'i1', name: 'Elevated errors', status: 'investigating', impact: 'major', created_at: new Date(NOW - 130 * 60e3).toISOString(), shortlink: 'https://stspg.io/x' }] };

/** A tool environment; `net` maps a part of the address to a function returning a Response. */
function world(net = {}, items = NEWS) {
  let watches = [];
  return {
    get watches() { return watches; }, set watches(w) { watches = w; }, now: NOW, items: async () => items,
    updateWatches: async (fn) => (watches = fn(watches)),
    fetch: async (url) => { const k = Object.keys(net).find((x) => String(url).includes(x)); if (!k) throw new TypeError('fetch failed'); return net[k](); },
  };
}
const use = async (name, args, env = world()) => runTool(name, { reason: 'Because.', ...args }, env);

// ---------- tools ----------
test('every tool has a clear name, a description and a fully described schema', () => {
  assert.equal(TOOLS.length, 4);
  for (const d of declarations()) {
    assert.equal(d.type, 'function'); assert.match(d.name, /^[a-z]+(_[a-z]+)+$/); assert.ok(d.description.length > 80, d.name);
    assert.ok(d.parameters.required.includes('reason'));
    for (const [k, p] of Object.entries(d.parameters.properties)) assert.ok(p.type && p.description, `${d.name}.${k}`);
  }
});

test('search_ai_news finds stories by keyword, kind and age', async () => {
  const titles = async (a) => (await use('search_ai_news', { query: '', kind: 'any', days: 7, ...a })).result.stories.map((s) => s.title);
  assert.deepEqual(await titles({ query: 'openai' }), ['Introducing a new ChatGPT model', 'Old Mistral story']);   // by source, newest first
  assert.deepEqual(await titles({ query: 'mistral', days: 1 }), []);
  const repos = (await use('search_ai_news', { query: 'trending AI', kind: 'github_repos', days: 7 })).result.stories;
  assert.deepEqual(repos.map((s) => s.repo), ['zed/agent', 'acme/turbo'], 'most stars first, with owner/name for the next tool');
});

test('search_ai_news: helpful messages for a bad range, no news and no match', async () => {
  assert.match((await use('search_ai_news', { query: 'x', kind: 'any', days: 30 })).result.error, /from 1 to 7, got 30.*use 7/);
  assert.match((await use('search_ai_news', { query: 'x', kind: 'any', days: 2 }, world({}, []))).result.error, /not collected any news yet/);
  const none = await use('search_ai_news', { query: 'quantum', kind: 'any', days: 2 });
  assert.ok(none.ok); assert.equal(none.result.found, 0); assert.match(none.result.hint, /broader keyword/);
});

test('check_service_status tells what is wrong, since when and for how long', async () => {
  const ok = await use('check_service_status', { service: 'claude' }, world({ 'status.claude.com': () => json(FINE) }));
  assert.deepEqual([ok.ok, ok.result.state, ok.result.problems], [true, 'operational', []]);
  const { result } = await use('check_service_status', { service: 'chatgpt' }, world({ 'status.openai.com': () => json(BROKEN) }));
  assert.equal(result.state, 'problem');
  assert.deepEqual([result.problems[0].title, result.problems[0].lasting, result.problems[0].since], ['Elevated errors', '2 h 10 min', BROKEN.incidents[0].created_at]);
  // A page that only marks parts as degraded doesn't say since when; the tool must not make up a time.
  const vague = { status: { indicator: 'minor', description: 'Partially degraded' }, components: [{ name: 'API', status: 'degraded_performance' }] };
  assert.equal((await use('check_service_status', { service: 'chatgpt' }, world({ 'status.openai.com': () => json(vague) }))).result.problems[0].since, null);
  // GitHub means all of GitHub here, not only Copilot.
  assert.equal((await use('check_service_status', { service: 'github' }, world({ 'githubstatus.com': () => json(BROKEN) }))).result.state, 'problem');
});

test('check_service_status: an unreachable status page is not reported as an outage', async () => {
  assert.match((await use('check_service_status', { service: 'claude' })).result.error, /Could not reach status\.claude\.com.*does not mean Claude is down/);
  assert.match((await use('check_service_status', { service: 'claude' }, world({ 'status.claude.com': () => json({}, 503) }))).result.error, /HTTP 503/);
});

test('get_github_repo_stats reads and works out live numbers', async () => {
  const env = world({ 'api.github.com/repos/zed/agent': () => json(REPO) });
  for (const repo of ['zed/agent', 'https://github.com/zed/agent', 'github.com/zed/agent.git']) {
    const { ok, result } = await use('get_github_repo_stats', { repo }, env);
    assert.ok(ok, repo); assert.deepEqual([result.stars, result.age_days, result.average_stars_per_day], [2600, 10, 260]);
  }
});

test('get_github_repo_stats: each failure says what to do next', async () => {
  const err = async (repo, reply) => (await use('get_github_repo_stats', { repo }, world(reply ? { 'api.github.com': reply } : {}))).result.error;
  assert.match(await err('vllm'), /not a full repository name.*owner\/name.*search_ai_news/);
  assert.match(await err('no/pe', () => json({}, 404)), /no public repository called no\/pe/);
  assert.match(await err('a/b', () => json({}, 403, { 'x-ratelimit-reset': String(Math.round((NOW + 20 * 60e3) / 1000)) })), /resets in 20 min.*Don't call this tool again/);
  assert.match(await err('a/b'), /Could not reach GitHub/);
});

test('create_watch saves each type, and explains every refusal', async () => {
  const env = world({ 'status.openai.com': () => json(FINE), 'api.github.com': () => json(REPO) });
  const make = (a) => use('create_watch', a, env);
  assert.equal((await make({ type: 'service_problem', target: 'ChatGPT' })).result.watch, 'When ChatGPT / OpenAI has a problem');
  assert.match((await make({ type: 'github_stars', target: 'zed/agent', threshold: 3000 })).result.current, /2600 stars now, 400 to go/);
  assert.ok((await make({ type: 'news', target: 'Mistral' })).ok);
  assert.equal(env.watches.length, 3);
  for (const [args, why] of [
    [{ type: 'service_problem', target: 'chatgpt' }, /already running/],
    [{ type: 'service_problem', target: 'netflix' }, /must be one of: chatgpt, claude/],
    [{ type: 'github_stars', target: 'zed/agent' }, /needs a threshold/],
    [{ type: 'github_stars', target: 'zed/agent', threshold: 100 }, /already has 2600 stars/],
    [{ type: 'news', target: 'AI news' }, /too general/],
  ]) { const r = await make(args); assert.equal(r.ok, false); assert.match(r.result.error, why); }
  assert.equal(env.watches.length, 3);
  for (let i = 3; i < MAX_WATCHES; i++) assert.ok((await make({ type: 'news', target: `company${i}` })).ok);
  assert.match((await make({ type: 'news', target: 'onemore' })).result.error, /already 10 watches/);
});

test('wrong arguments and unknown tools come back as instructions, not crashes', async () => {
  assert.match((await use('check_service_status', { service: 'netflix' })).result.error, /service must be one of chatgpt, claude, perplexity, github, got "netflix"/);
  assert.match((await use('search_ai_news', { query: 'x', kind: 'any', days: '3' })).result.error, /days must be an integer, got string/);
  assert.match((await use('search_ai_news', { query: 'x' })).result.error, /kind is missing; days is missing/);
  assert.match((await runTool('send_email', {}, world())).result.error, /no tool called send_email.*search_ai_news/);
  assert.ok((await runTool('search_ai_news', { query: '', kind: 'any', days: 7 }, world())).ok, 'a missing reason alone is fine');
  assert.equal((await runTool('check_service_status', undefined, world())).ok, false);
});

// ---------- the loop ----------
const thought = (signature, words) => ({ type: 'thought', signature, ...(words ? { summary: [{ type: 'text', text: words }] } : {}) });
const call = (id, name, args) => ({ type: 'function_call', id, name, arguments: { reason: `Why ${id}`, ...args } });
const say = (text) => ({ type: 'model_output', content: [{ type: 'text', text }] });
const turn = (...steps) => ({ status: steps.some((s) => s.type === 'function_call') ? 'requires_action' : 'completed', steps, usage: { total_input_tokens: 100, total_output_tokens: 10, total_thought_tokens: 5 } });

function gemini(replies) {
  const asked = [];
  globalThis.fetch = async (url, o) => {
    asked.push({ url: String(url), headers: o.headers, body: JSON.parse(o.body) });
    const r = typeof replies === 'function' ? replies(asked.length) : replies[asked.length - 1];
    if (!r) throw new Error('unexpected extra request');
    return r instanceof Response ? r : json(r);
  };
  return asked;
}
const TWO_STEP = [
  turn(thought('sig-1', 'I should look at the repos first.'), call('c1', 'search_ai_news', { query: '', kind: 'github_repos', days: 7 })),
  turn(thought('sig-2'), call('c2', 'get_github_repo_stats', { repo: 'zed/agent' })),
  turn(say('zed/agent has 2,600 stars.')),
];

test('the agent calls the model in a loop, and every query carries the whole history', async () => {
  const asked = gemini(TWO_STEP), events = [];
  const run = await askAgent({ question: 'Which repo is trending?', apiKey: 'test-key', env: world({ 'api.github.com': () => json(REPO) }), on: (e) => events.push(e.type) });
  assert.equal(run.answer, 'zed/agent has 2,600 stars.');
  assert.deepEqual(asked.map((a) => a.body.input.map((s) => s.type)), [
    ['user_input'],
    ['user_input', 'thought', 'function_call', 'function_result'],
    ['user_input', 'thought', 'function_call', 'function_result', 'thought', 'function_call', 'function_result'],
  ]);
  const last = asked[2].body;
  assert.deepEqual(last.input.slice(1, 3), TWO_STEP[0].steps, 'thoughts and calls go back exactly as received, signatures included');
  assert.deepEqual([last.input[3].call_id, last.input[3].name], ['c1', 'search_ai_news']);
  assert.match(last.input[3].result[0].text, /"repo":"zed\/agent"/);
  for (const { url, headers, body } of asked) {
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/interactions'); assert.equal(headers['x-goog-api-key'], 'test-key');
    assert.equal(body.store, false); assert.equal(body.model, 'gemini-3.5-flash-lite'); assert.equal(body.tools.length, 4);
  }
  assert.deepEqual(events, ['query', 'thought', 'call', 'result', 'query', 'call', 'result', 'query']);
  assert.deepEqual(run.usage, { input: 300, output: 45 });
  assert.equal(toolPath(run), 'search_ai_news → get_github_repo_stats');
});

test('a follow-up question carries the earlier conversation', async () => {
  const asked = gemini([turn(say('One.')), turn(say('Two.'))]);
  const a = await askAgent({ question: 'First?', apiKey: 'k', env: world() });
  await askAgent({ question: 'Second?', history: a.history, apiKey: 'k', env: world() });
  assert.deepEqual(asked[1].body.input.map((s) => s.content[0].text), ['First?', 'One.', 'Second?']);
  assert.equal(a.history.length, 2, 'the earlier history is not changed');
});

test('several calls in one reply all run, and a tool error goes back to the model', async () => {
  const asked = gemini([turn(call('a', 'check_service_status', { service: 'claude' }), call('b', 'check_service_status', { service: 'netflix' })), turn(say('Claude works.'))]);
  const run = await askAgent({ question: 'Down?', apiKey: 'k', env: world({ 'status.claude.com': () => json(FINE) }) });
  const results = asked[1].body.input.filter((s) => s.type === 'function_result');
  assert.deepEqual(results.map((r) => r.call_id), ['a', 'b']);
  assert.match(results[1].result[0].text, /must be one of chatgpt/);
  assert.deepEqual(run.queries[0].calls.map((c) => c.ok), [true, false]);
});

test('a model that never stops calling tools must answer on the last query', async () => {
  const asked = gemini((n) => (n < MAX_QUERIES ? turn(call(`c${n}`, 'search_ai_news', { query: '', kind: 'any', days: 7 })) : turn(say('That is all I found.'))));
  const run = await askAgent({ question: 'Loop', apiKey: 'k', env: world() });
  assert.equal(asked.length, MAX_QUERIES);
  assert.deepEqual(asked.map((a) => a.body.generation_config.tool_choice), [...Array(MAX_QUERIES - 1).fill('auto'), 'none']);
  assert.equal(run.answer, 'That is all I found.');
});

test('a busy or rate-limited model is asked again; a bad key is not', async () => {
  const busy = () => json({ error: { code: 503, message: 'overloaded', status: 'UNAVAILABLE' } }, 503), events = [];
  let asked = gemini([busy(), json({ error: { code: 429, message: 'quota' } }, 429), turn(say('Hi.'))]);
  await askAgent({ question: 'Q', apiKey: 'k', env: world(), waits: [1, 1], on: (e) => events.push(e.type) });
  assert.equal(asked.length, 3); assert.deepEqual(events, ['query', 'waiting', 'waiting']);
  gemini(() => busy());
  await assert.rejects(askAgent({ question: 'Q', apiKey: 'k', env: world(), waits: [1] }), { code: 'BUSY' });
  asked = gemini([json({ error: { code: 400, message: 'API key not valid.', status: 'INVALID_ARGUMENT' } }, 400)]);
  await assert.rejects(askAgent({ question: 'Q', apiKey: 'k', env: world(), waits: [1] }), { code: 'KEY' });
  assert.equal(asked.length, 1);
});

test('an empty or cut-off reply is an honest error, and Stop works while waiting', async () => {
  gemini([turn(thought('s'))]);
  await assert.rejects(askAgent({ question: 'Q', apiKey: 'k', env: world() }), { code: 'EMPTY' });
  gemini([{ ...turn(call('c', 'create_watch', { type: 'news' })), status: 'incomplete' }]);
  const env = world();
  await assert.rejects(askAgent({ question: 'Q', apiKey: 'k', env }), { code: 'CUT' });
  assert.equal(env.watches.length, 0, 'a half-written tool call is never run');
  gemini(() => json({}, 503));
  const stop = new AbortController(); setTimeout(() => stop.abort(), 20);
  await assert.rejects(askAgent({ question: 'Q', apiKey: 'k', env: world(), signal: stop.signal, waits: [60e3] }), { code: 'STOPPED' });
});

test('the log shows every query, call and result in order, and never the key', async () => {
  gemini(TWO_STEP);
  const run = await askAgent({ question: 'Which repo?', apiKey: 'SECRET-KEY', env: world({ 'api.github.com': () => json(REPO) }) });
  const log = toMarkdown([run], { note: 'Test.' });
  const order = ['Query 1', 'I should look at the repos first.', 'Tool call:** `search_ai_news`', 'Tool result** from `search_ai_news`', 'Query 2', 'Tool call:** `get_github_repo_stats`', '"stars": 2600', 'Query 3', 'Final result', '> zed/agent has 2,600 stars.'].map((x) => log.indexOf(x));
  assert.ok(order.every((p, i) => p > (order[i - 1] ?? -1)), order.join());
  assert.match(log, /whole history so far, 7 steps \(question, thought, tool call, tool result, thought, tool call, tool result\)/);
  assert.doesNotMatch(log, /SECRET-KEY|sig-1/);
});

// ---------- watches ----------
const watch = (o) => ({ id: o.type, createdAt: NOW - H, ...o });

test('a service watch alerts once per problem, and again after a recovery', async () => {
  let w = watch({ type: 'service_problem', target: 'chatgpt', inProblem: false }), state = BROKEN, at = NOW;
  const check = async () => { at += 5 * 60e3; const r = await checkWatches([w], [], { now: at, fetch: async () => json(state) }); w = { ...w, ...r.changes.get(w.id) }; return r.alerts; };
  assert.equal((await check())[0].message, 'Elevated errors'); assert.deepEqual(await check(), []);
  state = FINE; assert.deepEqual(await check(), []);
  state = BROKEN; assert.equal((await check()).length, 1);
});

test('a star watch fires once at the number, and a failed check never fires', async () => {
  const w = watch({ type: 'github_stars', target: 'zed/agent', threshold: 2600 });
  const failed = await checkWatches([w], [], { now: NOW, fetch: async () => json({}, 500) });
  assert.deepEqual(failed.alerts, []); assert.match(failed.changes.get(w.id).error, /HTTP 500/);
  const hit = await checkWatches([w], [], { now: NOW, fetch: async () => json(REPO) });
  assert.match(hit.alerts[0].title, /zed\/agent reached 2,600 stars/);
  const after = { ...w, ...hit.changes.get(w.id) };
  assert.equal((await checkWatches([after], [], { now: NOW + H, fetch: () => assert.fail('a finished watch is not checked') })).alerts.length, 0);
});

test('a news watch fires only for new, recent stories that contain every keyword', async () => {
  const w = watch({ type: 'news', target: 'Mistral funding', seenUntil: NOW - 60e3 });
  const at = (title, o) => story({ title, firstSeen: NOW, ts: NOW, ...o });
  const run = (items, x = w) => checkWatches([x], items, { now: NOW, fetch: () => assert.fail('no network needed') });
  assert.equal((await run([at('Mistral releases a model'), at('Mistral raises funding', { firstSeen: NOW - H }), at('Mistral funding from last week', { ts: NOW - 3 * 24 * H }), at('Mistral funding backlog', { seed: true })])).alerts.length, 0);
  const hit = await run([at('Mistral closes funding round')]);
  assert.equal(hit.alerts[0].message, 'Mistral closes funding round');
  assert.equal((await run([at('Mistral closes funding round')], { ...w, ...hit.changes.get(w.id) })).alerts.length, 0, 'not twice');
});

test('ten star watches stay under GitHub\'s 60 lookups an hour', async () => {
  let list = Array.from({ length: MAX_WATCHES }, (_, i) => watch({ id: `w${i}`, type: 'github_stars', target: `a/b${i}`, threshold: 1e6 })), calls = 0;
  list = list.map((w, i) => ({ ...w, id: `w${i}` }));
  for (let m = 0; m < 60; m++) {
    const { changes } = await checkWatches(list, [], { now: NOW + m * 60e3, fetch: async () => { calls++; return json(REPO); } });
    list = list.map((w) => ({ ...w, ...changes.get(w.id) }));
  }
  assert.ok(calls <= 50, `${calls} lookups`);
});

test('the background worker checks watches and shows the alert, even with other notifications off', async () => {
  const { createChromeMock } = await import('./chrome-mock.mjs');
  const m = createChromeMock();
  globalThis.chrome = m.chrome;
  Object.assign(m.chrome.storage.local.data, { settings: { disabledSources: [], notifications: false }, watches: [watch({ type: 'service_problem', target: 'chatgpt', inProblem: false })] });
  globalThis.fetch = async (url) => (String(url).includes('status.openai.com') ? json(BROKEN) : json({}, 500));
  await import('../src/background/service-worker.js');
  await m.fire('onAlarm', { name: 'poll' });
  const mine = m.notifications.filter((n) => /has a problem/.test(n.title));
  assert.equal(mine.length, 1); assert.equal(m.notifications.length, 1);
  assert.equal(m.chrome.storage.local.data.watches[0].inProblem, true);
  const reply = await new Promise((r) => m.fire('onMessage', { type: 'testWatch', id: 'service_problem' }, {}, r));
  assert.deepEqual(reply, { ok: true }); assert.match(m.notifications.at(-1).title, /^Test alert/);
  await m.fire('onMessage', { type: 'openAsk' }, {}, () => {});
  assert.match(m.tabsCreated.at(-1), /agent\/ask\.html$/);
  assert.equal(describeWatch({ type: 'news', target: 'vLLM' }), 'When there is news about “vLLM”');
});
