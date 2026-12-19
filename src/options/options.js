import { icon } from '../shared/icons.js';
import { SUMMARIZER_OPTIONS } from '../brief/summarize.js';
import { CATEGORIES, COMPANIES, SOURCES, TOPICS, DEFAULT_SETTINGS } from '../shared/config.js';
import { paintLogos } from '../shared/face.js';
import { timeAgo } from '../shared/util.js';
import { KEYS, esc, isSourceOn, loadKeys, updateSettings } from '../shared/view.js';

const $ = (id) => document.getElementById(id);
let rating = 0;

const withDefaults = (s = {}) => ({ ...DEFAULT_SETTINGS, ...s, categories: { ...DEFAULT_SETTINGS.categories, ...(s.categories || {}) } });
const patch = (fn) => updateSettings((s) => fn(withDefaults(s)));

async function render() {
  const d = await chrome.storage.local.get(['settings', 'items', 'sourceState', 'feedback.hidden', 'feedback.notes', 'feedback.summaryVotes']);
  const s = withDefaults(d.settings);
  // The lists below are rebuilt: remember which switch had the keyboard focus.
  const { cat, src, follow } = document.activeElement?.dataset || {};

  document.querySelectorAll('[data-setting]').forEach((el) => { el.checked = !!s[el.dataset.setting]; });

  const pick = (kind, key, label) => `<button type="button" class="pick" data-follow="${key}" data-kind="${kind}" aria-pressed="${(s.follows[kind] || []).includes(key)}">${label}</button>`;
  $('companies').innerHTML = Object.entries(COMPANIES).map(([k, c]) => pick('companies', k, c.label)).join('');
  $('topics').innerHTML = Object.entries(TOPICS).map(([k, l]) => pick('topics', k, l)).join('');

  $('cats').innerHTML = Object.entries(CATEGORIES).map(([k, c]) =>
    `<label class="switch"><span class="lbl"><span>${icon(k)} ${c.label}</span><small>${SOURCES.filter((x) => x.category === k).map((x) => x.name).join(', ')}</small></span><input type="checkbox" data-cat="${k}" ${s.categories[k] !== false ? 'checked' : ''}></label>`).join('');

  const st = d.sourceState || {};
  const counts = {};
  for (const it of d.items || []) counts[it.sourceId] = (counts[it.sourceId] || 0) + 1;
  const enabled = SOURCES.filter((x) => isSourceOn(x, s));
  const healthy = enabled.filter((x) => st[x.id] && !st[x.id].lastError).length;
  $('health').textContent = `${healthy}/${enabled.length} healthy`;
  $('health').className = `pill ${healthy === enabled.length ? 'ok' : healthy >= enabled.length * 0.8 ? 'warn' : 'err'}`;
  $('sources').innerHTML = SOURCES.map((x) => {
    const on = !s.disabledSources.includes(x.id);
    const state = st[x.id];
    const status = !on ? '<span class="pill">Off</span>'
      : !isSourceOn(x, s) ? `<span class="pill">Off · ${esc(CATEGORIES[x.category].label)} is hidden</span>`
      : !state ? '<span class="pill">Waiting…</span>'
      : state.lastError ? `<span class="pill err" title="${esc(state.lastError)}">⚠ ${esc(state.lastError)} · retry in ${Math.max(1, Math.round((state.nextAt - Date.now()) / 60000))}m</span>`
      : `<span class="pill ok">OK · ${timeAgo(state.lastOk)}${timeAgo(state.lastOk) === 'now' ? '' : ' ago'}</span>`;
    return `<tr><td><input type="checkbox" data-src="${x.id}" ${on ? 'checked' : ''} aria-label="Use ${esc(x.name)}"></td>
      <td><b>${esc(x.name)}</b><br><span class="small muted">every ${x.ttlMin} min</span></td>
      <td>${icon(x.category)} ${CATEGORIES[x.category].label}</td><td>${status}</td><td class="num">${counts[x.id] || 0}</td></tr>`;
  }).join('');

  if (cat || src || follow) document.querySelector(cat ? `[data-cat="${cat}"]` : src ? `[data-src="${src}"]` : `[data-follow="${follow}"]`)?.focus({ preventScroll: true });

  $('hidden').innerHTML = s.hiddenSites.length
    ? s.hiddenSites.map((h) => `<li>${esc(h)} <button data-unhide="${esc(h)}" aria-label="Show on ${esc(h)} again">✕</button></li>`).join('')
    : '<li class="muted">None. The card shows everywhere.</li>';

  document.querySelectorAll('input[name=aiProvider]').forEach((r) => { r.checked = r.value === s.aiProvider; });
  const keys = await loadKeys();
  document.querySelectorAll('[data-key]').forEach((el) => { if (document.activeElement !== el) el.value = keys[el.dataset.key]; });

  const notes = d['feedback.notes'] || [];
  const votes = d['feedback.summaryVotes'] || [];
  $('fbStats').textContent = `You've sent ${notes.length} feedback note${notes.length === 1 ? '' : 's'}, rated ${votes.length} summar${votes.length === 1 ? 'y' : 'ies'}, and hidden ${(d['feedback.hidden'] || []).length} item${(d['feedback.hidden'] || []).length === 1 ? '' : 's'} as “not interested”.`;
}

document.addEventListener('change', async (e) => {
  const el = e.target;
  if (el.dataset.setting) {
    await patch((s) => ({ ...s, [el.dataset.setting]: el.checked }));
    // "Start minimized" should take effect right away, not only for brand-new installs.
    if (el.dataset.setting === 'startMinimized') await chrome.storage.local.set({ 'ui.minimized': el.checked });
  }
  else if (el.dataset.cat) await patch((s) => ({ ...s, categories: { ...s.categories, [el.dataset.cat]: el.checked } }));
  else if (el.dataset.src) await patch((s) => {
    const set = new Set(s.disabledSources);
    el.checked ? set.delete(el.dataset.src) : set.add(el.dataset.src);
    return { ...s, disabledSources: [...set] };
  });
  else if (el.name === 'aiProvider') await patch((s) => ({ ...s, aiProvider: el.value }));
});

document.querySelectorAll('[data-key]').forEach((el) => el.addEventListener('change', () => chrome.storage.local.set({ [KEYS[el.dataset.key]]: el.value.trim() })));

document.addEventListener('click', async (e) => {
  const un = e.target.closest('[data-unhide]');
  if (un) await patch((s) => ({ ...s, hiddenSites: s.hiddenSites.filter((h) => h !== un.dataset.unhide) }));
  const fl = e.target.closest('[data-follow]');
  if (fl) {
    const { kind, follow: key } = fl.dataset, on = fl.getAttribute('aria-pressed') !== 'true';
    await patch((s) => ({ ...s, onboarded: true,
      follows: { ...s.follows, [kind]: on ? [...new Set([...(s.follows[kind] || []), key])] : (s.follows[kind] || []).filter((k) => k !== key) },
      categories: on && kind === 'topics' ? { ...s.categories, [key]: true } : s.categories }));      // following a topic also shows it
  }
  const r = e.target.closest('[data-rate]');
  if (r) {
    rating = Number(r.dataset.rate);
    document.querySelectorAll('[data-rate]').forEach((b) => { b.setAttribute('aria-checked', String(Number(b.dataset.rate) === rating)); b.classList.toggle('lit', Number(b.dataset.rate) <= rating); });
  }
});

$('addSite').addEventListener('submit', async (e) => {
  e.preventDefault();
  let v = $('siteInput').value.trim();
  if (!v) return;
  // Accept anything a person might paste (full link, port, capitals) and keep just the host name.
  try { v = new URL(v.includes('://') ? v : 'https://' + v).hostname.replace(/^www\./, ''); } catch { v = ''; }
  $('siteInput').setCustomValidity(v ? '' : 'Enter a website, like meet.google.com');
  if (!v) { $('siteInput').reportValidity(); return; }
  await patch((s) => ({ ...s, hiddenSites: [...new Set([...s.hiddenSites, v])] }));
  $('siteInput').value = '';
});

$('siteInput').addEventListener('input', (e) => e.target.setCustomValidity(''));

$('refresh').addEventListener('click', async () => {
  $('refresh').disabled = true; $('refresh').textContent = 'Checking…';
  await chrome.runtime.sendMessage({ type: 'refresh' }).catch(() => {});
  $('refresh').disabled = false; $('refresh').textContent = 'Check now';
});

$('shortcuts').addEventListener('click', (e) => { e.preventDefault(); chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }); });

$('fbSend').addEventListener('click', async () => {
  const text = $('fbText').value.trim();
  if (!rating && !text) { $('fbMsg').textContent = 'Pick a rating or write a note first.'; return; }
  const { 'feedback.notes': notes = [] } = await chrome.storage.local.get('feedback.notes');
  notes.push({ at: Date.now(), rating, text, version: chrome.runtime.getManifest().version });
  await chrome.storage.local.set({ 'feedback.notes': notes.slice(-100) });
  $('fbText').value = ''; rating = 0;
  document.querySelectorAll('[data-rate]').forEach((b) => { b.setAttribute('aria-checked', 'false'); b.classList.remove('lit'); });
  $('fbMsg').textContent = 'Thank you! 💜 Saved.';
});

$('clear').addEventListener('click', async () => {
  if (!confirm('Clear all downloaded news, “not interested” choices and feedback? Your settings and saved stories stay.')) return;
  await chrome.storage.local.remove(['feedback.notes', 'feedback.summaryVotes', 'feedback.dislikes']);
  await chrome.runtime.sendMessage({ type: 'clearData' });
});

(async () => {
  paintLogos('curious');
  const p = new URLSearchParams(location.search);
  if (p.get('welcome')) $('welcome').hidden = false;
  await render();                          // first: Chrome can take seconds to answer about its on-device AI
  if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
  let msg = 'Chrome\'s on-device AI is not available in this browser. You can still use a Claude or Gemini key.';
  if ('Summarizer' in self) {
    try {
      const a = await self.Summarizer.availability(SUMMARIZER_OPTIONS);
      msg = a === 'available' ? '✅ Chrome\'s on-device AI is ready: summaries are free and private.'
        : a === 'unavailable' ? 'Chrome\'s on-device AI isn\'t supported on this computer. You can use a Claude or Gemini key instead.'
        : '⬇️ Chrome\'s on-device AI is supported; it downloads once, the first time you summarize.';
    } catch {}
  }
  $('ondevice').textContent = msg;
})();

chrome.storage.onChanged.addListener((_c, area) => { if (area === 'local') render(); });
