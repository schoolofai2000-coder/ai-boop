import { MODELS } from '../ai/models.js';
import { paintLogos } from '../shared/face.js';
import { esc, loadKeys, visibleItems } from '../shared/view.js';
import { timeAgo } from '../shared/util.js';
import { askAgent } from './agent.js';
import { toMarkdown } from './log.js';
import { describeWatch, updateWatches } from './watches.js';

const $ = (id) => document.getElementById(id);
const EXAMPLES = [
  'Is ChatGPT, Claude, Perplexity or GitHub down right now? If so, since when?',
  'Which new open-source AI repo is trending this week, and how many stars does it have right now?',
  'Tell me as soon as ChatGPT has a problem.',
];
const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;

let key = '', history = [], runs = [], working = null;

const env = {
  fetch: (...a) => fetch(...a),
  updateWatches,
  async items() {
    const d = await chrome.storage.local.get(['items', 'settings', 'feedback.hidden']);
    return visibleItems(d.items, d.settings, d['feedback.hidden']);
  },
};

// ---------- the reasoning chain ----------
function callHtml(c) {
  const args = Object.entries(c.args).map(([k, v]) => `${esc(k)}: ${esc(JSON.stringify(v))}`).join(', ');
  const result = c.result === undefined ? '<div class="run-ing"><span class="spinner"></span>Running…</div>'
    : `<details open><summary><span class="pill ${c.ok ? 'ok' : 'warn'}">${c.ok ? 'Result' : 'Error'}</span>${esc(c.ok ? headline(c) : c.result.error)}</summary>${c.ok ? `<pre>${esc(JSON.stringify(c.result, null, 2))}</pre>` : ''}</details>`;
  return `<div class="call"><div class="sig"><b>${esc(c.name)}</b>(${args})</div>${result}</div>`;
}
/** One plain line for a result, so the chain can be followed without reading JSON. */
function headline({ name, result: r }) {
  if (name === 'search_ai_news') return r.found ? `${r.found} ${r.found === 1 ? 'story' : 'stories'}: ${r.stories[0].title}${r.found > 1 ? ' …' : ''}` : 'No matching stories';
  if (name === 'check_service_status') return r.state === 'operational' ? `${r.service} is working normally` : `${r.service}: ${r.problems[0].title}${r.problems[0].lasting ? `, for ${r.problems[0].lasting}` : ''}`;
  if (name === 'get_github_repo_stats') return `${r.repo}: ${r.stars.toLocaleString('en-US')} stars, about ${r.average_stars_per_day.toLocaleString('en-US')} a day`;
  return `Saved: ${r.watch}`;
}

function runHtml(v) {
  const steps = v.queries.map((q) => `<li>
    <div class="qh">Query ${q.n}<small>${q.carried === 1 ? 'sent your question' : `sent the whole history, ${q.carried} steps`}</small></div>
    ${[...q.thoughts, ...q.texts].map((t) => `<p class="why">${esc(t)}</p>`).join('')}
    ${q.calls.map((c) => `${c.reason ? `<p class="why">${esc(c.reason)}</p>` : ''}${callHtml(c)}`).join('')}
    ${q.waiting ? `<p class="why"><span class="spinner"></span>${esc(q.waiting)}</p>` : q.thinking ? '<p class="why"><span class="spinner"></span>Thinking…</p>' : ''}
    ${v.done && q === v.queries.at(-1) ? '<p class="why">Boop has what it needs and answers.</p>' : ''}</li>`).join('');
  const tools = v.done?.queries.reduce((n, q) => n + q.calls.length, 0);
  const end = v.done ? `<div class="answer">${esc(v.done.answer)}</div><div class="sum"><span class="pill">${esc(MODELS[v.done.model].label)}</span><span class="pill">${v.done.queries.length} ${v.done.queries.length === 1 ? 'query' : 'queries'}</span><span class="pill">${tools} tool ${tools === 1 ? 'call' : 'calls'}</span><span class="pill">${secs(v.done.ms)}</span></div>`
    : v.error ? `<div class="fail">${esc(v.error)}</div>` : '';
  return `<div class="asked">${esc(v.question)}</div><div class="card"><ol class="steps">${steps}</ol>${end}</div>`;
}

// ---------- asking ----------
async function ask(question) {
  question = question.trim();
  if (!question || working || !key) return;
  const ctrl = (working = new AbortController());
  const v = { question, queries: [] }, box = document.createElement('section');
  box.className = 'run';
  $('chat').append(box);
  $('intro').hidden = true; $('q').value = '';
  const draw = () => {
    box.innerHTML = runHtml(v);
    box.scrollIntoView({ block: 'end', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  busy();
  const on = (e) => {
    if (e.type === 'query') v.queries.push({ n: e.n, carried: e.carried, thoughts: [], texts: [], calls: [], thinking: true });
    const q = v.queries.at(-1);
    if (e.type === 'waiting') q.waiting = `${e.message.split('. ')[0]}. Trying again in ${e.ms / 1000} seconds…`;
    else q.waiting = '';
    if (e.type === 'thought') q.thoughts.push(e.text);
    if (e.type === 'text') q.texts.push(e.text);
    if (e.type === 'call') q.calls[e.i] = e.call;
    if (e.type !== 'query' && e.type !== 'waiting') q.thinking = false;
    draw();
  };
  try {
    const run = await askAgent({ question, history, model: $('model').value, apiKey: key, env, signal: ctrl.signal, on });
    if (working !== ctrl) return;                    // "Start over" was pressed meanwhile
    history = run.history; runs.push(run); v.done = run;
  } catch (e) {
    if (working !== ctrl) return;
    if (!e.code) console.error('[AI Boop] agent failed', e);
    // The unfinished question is not added to the history, so the next one starts from a clean state.
    v.error = e.code === 'STOPPED' ? 'Stopped.' : e.message;
  }
  for (const q of v.queries) { q.thinking = false; q.waiting = ''; q.calls = q.calls.map((c) => (c.result === undefined ? { ...c, ok: false, result: { error: 'Stopped before it finished.' } } : c)); }
  working = null;
  draw(); busy();
  $('q').focus({ preventScroll: true });
}

function busy() {
  const on = !!working;
  $('send').hidden = on; $('stop').hidden = !on;
  $('send').disabled = !key; $('model').disabled = on;
  $('q').disabled = !key;
  $('nokey').hidden = !!key;
  $('logbar').hidden = !runs.length && !$('chat').childElementCount;
  for (const id of ['copylog', 'savelog']) $(id).disabled = !runs.length || on;
  for (const b of $('examples').children) b.disabled = !key || on;
}

$('examples').innerHTML = EXAMPLES.map((x) => `<button type="button">${esc(x)}</button>`).join('');
$('examples').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) ask(b.textContent); });
$('form').addEventListener('submit', (e) => { e.preventDefault(); ask($('q').value); });
$('stop').addEventListener('click', () => working?.abort());
$('addkey').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'openOptions', section: 'ai' }));
$('fresh').addEventListener('click', () => {
  working?.abort(); working = null;
  history = []; runs = []; $('chat').innerHTML = ''; $('intro').hidden = false; $('logstatus').textContent = '';
  busy(); $('q').focus();
});

// ---------- log ----------
$('copylog').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(toMarkdown(runs)); $('logstatus').textContent = 'Copied.'; } catch { $('logstatus').textContent = 'Chrome did not allow copying. Use Export log.'; }
});
$('savelog').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([toMarkdown(runs)], { type: 'text/markdown' }));
  Object.assign(document.createElement('a'), { href: url, download: `ask-boop-log-${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.md` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10e3);
  $('logstatus').textContent = 'Saved to your downloads.';
});

// ---------- watches ----------
async function drawWatches() {
  const { watches = [] } = await chrome.storage.local.get('watches');
  $('watches').innerHTML = watches.map((w) => {
    const state = w.error ? `Last check failed: ${w.error}` : w.done ? `Done, it happened ${timeAgo(w.firedAt)} ago` : w.firedAt ? `Last alert ${timeAgo(w.firedAt)} ago, still watching` : 'Watching';
    const now = w.done ? '' : w.last ? ` · ${w.last.toLocaleString('en-US')} stars now` : w.inProblem ? ' · it has a problem now' : '';
    return `<li><span class="w"><b>${esc(describeWatch(w))}</b><small>${esc((state + now).replace('now ago', 'just now'))}</small></span>
      ${w.done ? '' : `<button class="btn sm" data-test="${esc(w.id)}" title="Shows what the alert will look like">Test alert</button>`}<button class="btn sm" data-remove="${esc(w.id)}" aria-label="Remove: ${esc(describeWatch(w))}">Remove</button></li>`;
  }).join('') || '<li class="muted">None yet. Try “Tell me as soon as ChatGPT has a problem.”</li>';
}
$('watches').addEventListener('click', (e) => {
  const { remove, test } = e.target.closest('button')?.dataset || {};
  if (remove) updateWatches((list) => list.filter((w) => w.id !== remove));
  if (test) chrome.runtime.sendMessage({ type: 'testWatch', id: test }).catch(() => {});
});

chrome.storage.onChanged.addListener(async (c, area) => {
  if (area !== 'local') return;
  if (c.watches) drawWatches();
  if (c['secret.geminiApiKey']) { key = (await loadKeys()).gemini; busy(); }
});

const [keys, { settings = {} }] = await Promise.all([loadKeys(), chrome.storage.local.get('settings')]);
key = keys.gemini;
if (settings.aiProvider === 'gemini') $('model').value = 'gemini';
paintLogos('curious'); busy(); drawWatches();
if (key) $('q').focus();
