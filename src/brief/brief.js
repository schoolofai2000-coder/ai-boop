import { paintLogos } from '../shared/face.js';
import { icon } from '../shared/icons.js';
import { CATEGORIES, CATEGORY_ORDER } from '../shared/config.js';
import { esc, loadKeys, safeUrl, sortKey, updateSettings, visibleItems } from '../shared/view.js';
import { MODELS } from '../ai/models.js';
import { SECTION_TITLES, briefToText } from '../ai/write-brief.js';
import { summarizeDay, digestText, quickSummary } from './summarize.js';

const $ = (id) => document.getElementById(id);
const ORDER = CATEGORY_ORDER;

let dayOffset = '24h';
let dayItems = [];
let lastSummary = null;
let run = 0;            // id of the latest summary run; switching the day makes older runs irrelevant
let busy = false;

function dayRange(offset) {
  if (offset === '24h') return [Date.now() - 86400e3, Date.now() + 60e3];
  const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - offset);
  const end = new Date(start); end.setDate(end.getDate() + 1);
  return [start.getTime(), end.getTime()];
}

async function load() {
  const d = await chrome.storage.local.get(['items', 'settings', 'feedback.hidden']);
  const settings = d.settings || {};
  $('engine').value = settings.aiProvider || 'auto';
  const [from, to] = dayRange(dayOffset);
  // An item belongs to the day it was published — or, for "trending now" items, the day we first saw it.
  // An outage that is still going on belongs to today, whenever it began.
  dayItems = visibleItems(d.items, settings, d['feedback.hidden'])
    .filter((i) => { const t = sortKey(i); return (t >= from && t < to) || (i.status === 'active' && dayOffset !== 1); })
    .sort((a, b) => sortKey(b) - sortKey(a));

  const date = new Date(from);
  const label = { '24h': 'The last 24 hours in AI', 0: 'Today in AI', 1: 'Yesterday in AI' }[dayOffset];
  $('date').textContent = dayOffset === '24h' ? label : `${label} · ${date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}`;
  document.title = `AI Boop · ${label}`;

  const count = (c) => dayItems.filter((i) => i.category === c).length;
  $('tiles').innerHTML = [
    `<div class="tile"><div class="num">${dayItems.length}</div><div class="cap">total updates</div></div>`,
    ...ORDER.map((c) => `<div class="tile"><div class="num">${count(c)}</div><div class="cap">${icon(c)} ${CATEGORIES[c].label}</div></div>`),
  ].join('');

  $('sections').innerHTML = dayItems.length ? ORDER.map((c) => {
    const list = dayItems.filter((i) => i.category === c);
    if (!list.length) return '';
    return `<section class="sec"><h2>${icon(c)} ${CATEGORIES[c].label}<span class="pill">${list.length}</span></h2><ol>${list.map((i) => `
      <li><a href="${esc(safeUrl(i.url))}" target="_blank" rel="noopener">
        <div class="t">${esc(i.title)} ${i.status === 'active' ? '<span class="pill live">LIVE</span>' : i.status === 'resolved' ? '<span class="pill ok">Resolved</span>' : ''}</div>
        <div class="m">${esc(i.source)} · ${new Date(sortKey(i)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${i.meta ? ' · ' + esc(i.meta) : ''}${i.alsoOn?.length ? ' · also on ' + esc(i.alsoOn.join(', ')) : ''}</div>
      </a></li>`).join('')}</ol></section>`;
  }).join('') : `<div class="card empty muted">No updates stored for this day yet. AI Boop keeps the last 7 days while your browser is open.</div>`;

  $('summarize').disabled = busy || !dayItems.length;
}

// Tiny, safe markdown → HTML (headings, bullets, bold). Input is escaped first.
function md(text) {
  const lines = esc(text).split('\n');
  let html = '', inList = false;
  for (const raw of lines) {
    const line = raw.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    const li = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)/);
    if (li) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${li[1]}</li>`; continue; }
    if (inList) { html += '</ul>'; inList = false; }
    const h = line.match(/^#{1,4}\s+(.*)/);
    if (h) html += `<h3>${h[1]}</h3>`;
    else if (line.trim()) html += `<p>${line}</p>`;
  }
  return html + (inList ? '</ul>' : '');
}

// A streamed brief, finished or half-written. Every word comes from a model, so everything is escaped, and a
// link is only ever the real story's own address, looked up by its id.
function briefHtml(brief, stories) {
  const line = (e) => {
    if (!e || typeof e.text !== 'string') return '';        // still arriving
    const story = stories.get(e.id);
    const words = `${e.name ? `<b>${esc(e.name)}</b>: ` : ''}${esc(e.text)}`;
    return `<li>${story ? `<a href="${esc(safeUrl(story.url))}" target="_blank" rel="noopener" title="${esc(story.source)}">${words}</a>` : words}${
      e.status === 'ongoing' ? ' <span class="pill live">Ongoing</span>' : e.status === 'resolved' ? ' <span class="pill ok">Resolved</span>' : ''}</li>`;
  };
  return (brief.headline ? `<p class="lead">${esc(brief.headline)}</p>` : '') + Object.entries(SECTION_TITLES).map(([key, title]) => {
    if (!Array.isArray(brief[key])) return '';
    const lines = brief[key].map(line).join('');
    return lines ? `<h3>${title}</h3><ul>${lines}</ul>` : '';
  }).join('');
}

const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;

/** Shows how the reply did: valid or not, retried or not, how long it took and what it cost. */
function proofHtml({ ok, brief, replies, cost, ms, firstMs, label }, testMode) {
  const pill = (cls, text) => `<span class="pill ${cls}">${text}</span>`;
  const failedFirst = replies.length > 1;
  return `<div class="proof">${pill('', esc(label))}${
    ok ? pill('ok', '✓ Valid JSON') + (failedFirst ? pill('warn', 'Fixed on the retry') : pill('ok', 'First try')) : pill('err', '✕ Failed the check')}${
    pill('', `${seconds(ms)} total`)}${firstMs == null ? '' : pill('', `first words in ${seconds(firstMs)}`)}${pill('', `$${cost.toFixed(5)}`)}</div>${
    failedFirst ? `<details${testMode ? ' open' : ''}><summary>Why it was asked again</summary><pre>${testMode ? 'Test mode: the first reply was cut short on purpose.\n\n' : ''}${esc(replies[0].errors.join('\n'))}</pre></details>` : ''}${
    ok ? `<details><summary>See the JSON</summary><pre>${esc(JSON.stringify(brief, null, 2))}</pre></details>` : ''}`;
}

// brief.html?test=retry breaks the first reply on purpose, to see the check and the retry working.
const TEST_RETRY = new URLSearchParams(location.search).get('test') === 'retry';
let stopWriting = null;

$('summarize').addEventListener('click', async () => {
  const id = ++run, items = dayItems;      // the list can change while the model is writing
  const current = () => id === run;
  const out = $('sum-out'), stopper = stopWriting = new AbortController();
  const status = (msg) => { if (current()) $('sum-status').innerHTML = `<span class="spinner"></span>${esc(msg)}`; };
  const show = (html) => { out.innerHTML = html; out.hidden = !html; };
  busy = true;
  $('summarize').disabled = true;
  document.querySelectorAll('[data-vote]').forEach((x) => x.classList.remove('voted'));
  show('');
  $('sum-proof').hidden = true;
  $('sum-feedback').hidden = true;
  status(TEST_RETRY ? 'Test mode: the first reply will be cut short on purpose…' : 'Reading the whole day…');
  let proof = null;
  try {
    const { settings = {} } = await chrome.storage.local.get('settings');
    const on = {
      partial: (brief, stories) => { if (current()) { out.classList.add('writing'); show(briefHtml(brief, stories)); } },
      retry: (errors) => { if (current()) { show(''); status(`The first reply failed the check: ${errors[0]}. Asking once more…`); } },
    };
    const res = await summarizeDay(items, settings, status, { keys: await loadKeys(), signal: stopper.signal, on, damageFirst: TEST_RETRY });
    if (!current()) return;
    proof = res.result;
    if (proof) { lastSummary = briefToText(proof.brief); show(briefHtml(proof.brief, proof.stories)); }
    else { lastSummary = res.text; show(`${md(res.text)}<div class="engine small muted">Summarized by ${esc(res.engine)} · from ${items.length} updates</div>`); }
  } catch (e) {
    // Graceful degradation: no AI engine (or it failed) → still give the reader a useful brief.
    if (!current()) return;
    proof = e.result;
    lastSummary = quickSummary(items);
    const settingsLink = (text) => `<a href="../options/options.html#ai">${text}</a>`;
    show(`${md(lastSummary)}<div class="engine small muted">Quick summary built from ${items.length} updates, ranked by importance. ${
      e.code === 'OFF' ? `AI writing is switched off in ${settingsLink('Settings')}.`
        : e.needsKey ? `To use ${esc(MODELS[e.needsKey].label)}, ${settingsLink('add your API key')}.`
        : e.code === 'NO_ENGINE' ? `For an AI-written brief, ${settingsLink('add a Claude or Gemini key')}; Chrome's on-device AI isn't ready on this computer.`
        : `The AI summary didn't work: ${esc(e.message)}`}</div>`);
  } finally {
    if (current()) {
      out.classList.remove('writing');
      $('sum-proof').innerHTML = proof ? proofHtml(proof, TEST_RETRY) : '';
      $('sum-proof').hidden = !proof;
      $('sum-feedback').hidden = false;
      $('sum-status').textContent = '';
      busy = false;
      $('summarize').disabled = !dayItems.length;
    }
  }
});

$('engine').addEventListener('change', (e) => updateSettings((s) => ({ ...s, aiProvider: e.target.value })));

document.querySelectorAll('[data-vote]').forEach((b) => b.addEventListener('click', async () => {
  document.querySelectorAll('[data-vote]').forEach((x) => x.classList.toggle('voted', x === b));
  const { 'feedback.summaryVotes': votes = [] } = await chrome.storage.local.get('feedback.summaryVotes');
  votes.push({ at: Date.now(), vote: b.dataset.vote, items: dayItems.length });
  await chrome.storage.local.set({ 'feedback.summaryVotes': votes.slice(-200) });
}));

$('copy').addEventListener('click', async () => {
  const text = `AI Boop · ${$('date').textContent}\n\n${lastSummary || ''}\n\n---\n${digestText(dayItems, 80)}`;
  $('copy').textContent = await navigator.clipboard.writeText(text).then(() => 'Copied ✓', () => 'Couldn\'t copy');
  setTimeout(() => { $('copy').textContent = 'Copy brief'; }, 1500);
});

document.querySelectorAll('[data-day]').forEach((b) => b.addEventListener('click', () => {
  dayOffset = b.dataset.day === '24h' ? '24h' : Number(b.dataset.day);
  document.querySelectorAll('[data-day]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
  run++; busy = false; stopWriting?.abort();        // a summary still being written belongs to the previous day
  $('sum-out').hidden = true; $('sum-feedback').hidden = true; $('sum-proof').hidden = true;
  $('sum-status').textContent = 'One click turns all of these updates into a short brief.';
  load();
}));

chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && (c.items || c.settings)) load(); });
load();
paintLogos('curious');
