// End-to-end UI check in real Chrome (headless), with fixed data and no outside network.
// Run: npm run e2e     (macOS Chrome path by default; override with CHROME=/path/to/chrome)
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const EXT_DIR = process.env.EXT_DIR || join(dirname(fileURLToPath(import.meta.url)), '..');     // or an unpacked store package
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9400 + Math.floor(Math.random() * 300);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0, passed = 0;
const check = (name, ok, info = '') => { ok ? passed++ : failed++; console.log(`${ok ? '✔' : '✖'} ${name}${ok || info === '' ? '' : `  → ${JSON.stringify(info)}`}`); };

// ---------- local pages ----------
const server = createServer((req, res) => {
  if (req.url === '/feed.xml') return res.writeHead(200, { 'content-type': 'text/xml' }).end('<?xml version="1.0"?><note><a>1</a></note>');
  const strict = req.url === '/strict';
  res.writeHead(200, { 'content-type': 'text/html', ...(strict ? { 'content-security-policy': "default-src 'none'; require-trusted-types-for 'script'; trusted-types 'none'" } : {}) });
  res.end('<!doctype html><title>t</title><body style="height:3000px"><p>hello</p></body>');
}).listen(0);
const SITE = `http://localhost:${server.address().port}`;

// ---------- Chrome over CDP ----------
const profile = mkdtempSync(join(tmpdir(), 'boop-e2e-'));
const chromeProc = spawn(CHROME, ['--headless=new', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, '--no-first-run', '--enable-unsafe-extension-debugging',
  '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE *.localhost , EXCLUDE 127.0.0.1', '--window-size=1280,860', 'about:blank'], { stdio: 'ignore' });
const BASE = `http://127.0.0.1:${PORT}`;
const list = async () => (await fetch(BASE + '/json/list')).json();
function connect(url) {
  const ws = new WebSocket(url); let id = 0; const pending = new Map(), contexts = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.method === 'Runtime.executionContextCreated') contexts.push(m.params.context);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  const call = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  return new Promise((r) => (ws.onopen = () => r({ call, contexts })));
}
const ev = async (c, expression, contextId) => {
  const r = await c.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, ...(contextId ? { contextId } : {}) });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'eval failed');
  return r.result?.result?.value;
};
for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/json/version'); break; } catch { await sleep(250); } }
const browser = await connect((await (await fetch(BASE + '/json/version')).json()).webSocketDebuggerUrl);

async function open(url, { init, focus = true, wait = 900 } = {}) {
  const { result: { targetId } } = await browser.call('Target.createTarget', { url: 'about:blank' });
  await sleep(150);
  const c = await connect((await list()).find((x) => x.id === targetId).webSocketDebuggerUrl);
  await c.call('Page.enable'); await c.call('Runtime.enable'); await c.call('DOM.enable');
  if (focus) await c.call('Emulation.setFocusEmulationEnabled', { enabled: true });
  if (init) await c.call('Page.addScriptToEvaluateOnNewDocument', { source: init });
  await c.call('Page.navigate', { url });
  await sleep(wait);
  /** Run fn(shadowRoot, arg) inside the card's closed shadow root. */
  const inCard = async (fn, arg) => {
    const { result } = await c.call('DOM.getDocument', { depth: -1, pierce: true });
    let root = null;
    (function walk(node) { if (node.nodeName?.toLowerCase() === 'ai-boop-widget') root = node.shadowRoots?.[0]; for (const k of node.children || []) walk(k); })(result.root);
    if (!root) return undefined;
    const { result: { object } } = await c.call('DOM.resolveNode', { backendNodeId: root.backendNodeId });
    const r = await c.call('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: `function (arg) { return (${fn})(this, arg); }`, arguments: [{ value: arg ?? null }], returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description);
    return r.result.result.value;
  };
  return { c, inCard, eval: (e) => ev(c, e), close: () => browser.call('Target.closeTarget', { targetId }), isolated: () => c.contexts.filter((x) => x.auxData?.type === 'isolated' && /boop/i.test(x.name)).at(-1)?.id };
}
const click = (sel) => [`(r, s) => { const el = r.querySelector(s); if (!el) return 'missing'; el.click(); return 'ok'; }`, sel];

try {
  const ext = await open('chrome://extensions');
  await ext.eval(`new Promise(r => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }, () => r(1)))`);
  const { result: { id: EXT } } = await browser.call('Extensions.loadUnpacked', { path: EXT_DIR });
  await sleep(2500);
  const page = (p) => `chrome-extension://${EXT}/src/${p}`;
  // An extension page is our stable handle on chrome.storage (the worker may go to sleep).
  const ctl = await open(page('options/options.html'));
  const set = (o) => ctl.eval(`chrome.storage.local.set(${JSON.stringify(o)})`);
  const get = async (k) => ctl.eval(`chrome.storage.local.get(${JSON.stringify(k)}).then(d => d[${JSON.stringify(k)}])`);
  const setting = async (o) => set({ settings: { ...(await get('settings')), ...o } });
  const CATS = ['launch', 'breaking', 'tools', 'research', 'trending', 'opensource', 'curators'];
  const fixtures = () => {
    const now = Date.now();
    return Array.from({ length: 35 }, (_, i) => ({ id: `t:${i}`, sourceId: 'openai', source: 'OpenAI', trust: 'official', category: CATS[i % 7], title: `Story ${i}`, url: `https://example.com/${i}`, ts: now - i * 60e3, firstSeen: now - 60e3 }));
  };
  const reset = async (extra = {}) => { await set({ items: fixtures(), lastPoll: Date.now(), 'ui.lastSeenAt': 1, 'ui.minimized': false, 'feedback.hidden': [], 'feedback.dislikes': {}, 'ui.saved': [], 'ui.caughtUp': null, 'ui.pos': { right: 20, bottom: 20 }, ...extra }); await setting({ enabled: true, onboarded: true, follows: { companies: [], topics: [] }, hiddenSites: [], sound: false, disabledSources: [] }); };

  // ---------- floating card ----------
  await reset();
  let p = await open(SITE + '/');
  check('card renders', (await p.inCard(`r => r.querySelectorAll('.item').length`)) > 0);
  await p.inCard(...click('[data-key="all"]'));
  const chip = await p.inCard(`async r => { const row = r.querySelector('.chips'); row.scrollLeft = 9999; await new Promise(q => setTimeout(q, 80)); const list = r.querySelector('.list'); list.scrollTop = 400;
    [...r.querySelectorAll('.chip')].find(c => c.dataset.cat === 'curators').click(); const n = r.querySelector('.chips'), on = r.querySelector('.chip.on').getBoundingClientRect(), box = n.getBoundingClientRect();
    return { visible: on.left >= box.left - 1 && on.right <= box.right + 1, end: n.classList.contains('end') }; }`);
  check('filter row keeps its position when you pick a filter at the end', chip.visible && chip.end, chip);
  const top = await p.inCard(`async r => { r.querySelector('[data-cat="all"]').click(); r.querySelector('.list').scrollTop = 500; r.querySelector('[data-cat="launch"]').click(); r.querySelector('[data-cat="all"]').click(); r.querySelector('.list').scrollTop = 500; r.querySelector('[data-cat="all"]').click(); return r.querySelector('.list').scrollTop; }`);
  check('picking a filter starts at the top of the list', top === 0, top);
  await p.inCard(...click('[data-act="menu"]'));
  await p.c.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: 60, y: 60, button: 'left', clickCount: 1 });
  await p.c.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 60, y: 60, button: 'left', clickCount: 1 });
  check('⋯ menu closes when you click the page', await p.inCard(`r => !r.querySelector('.menu')`));
  await p.inCard(`r => { const b = r.querySelector('[data-act="minimize"]'); b.focus(); b.click(); }`);
  check('keyboard focus follows minimize → bubble', (await p.inCard(`r => r.activeElement?.dataset.act`)) === 'expand');
  await p.inCard(...click('[data-act="expand"]'));
  // Drag, then lose the mouse-up (released over an iframe or outside the window).
  const box = await p.inCard(`r => { const b = r.querySelector('.brand').getBoundingClientRect(); return { x: b.x + 20, y: b.y + 10 }; }`);
  const mouse = (type, x, y, buttons) => p.c.call('Input.dispatchMouseEvent', { type, x, y, button: buttons || type === 'mousePressed' ? 'left' : 'none', buttons, clickCount: 1 });
  await mouse('mousePressed', box.x, box.y, 1); await mouse('mouseMoved', box.x - 80, box.y - 20, 1);
  const x1 = await p.inCard(`r => r.host.getBoundingClientRect().x`);
  await mouse('mouseMoved', box.x - 300, box.y - 60, 0);
  const x2 = await p.inCard(`r => r.host.getBoundingClientRect().x`);
  check('dragging works', x1 < box.x - 80, x1);
  check('card does not stick to the cursor after a lost mouse-up', Math.abs(x1 - x2) < 2, { x1, x2 });
  await mouse('mouseReleased', box.x - 300, box.y - 60, 0);
  await p.inCard(`async r => { for (let i = 0; i < 2; i++) { r.querySelector('.item [data-act="dislike"]').click(); r.querySelector('[data-act="undo-hide"]')?.click(); await new Promise(q => setTimeout(q, 60)); } }`);
  await sleep(200);
  check('Undo also takes back the "not interested" vote', !((await get('feedback.dislikes'))?.openai), await get('feedback.dislikes'));
  await p.c.call('Emulation.setEmulatedMedia', { media: 'print' });
  check('card is left out of printed pages', (await p.eval(`getComputedStyle(document.querySelector('ai-boop-widget')).display`)) === 'none');
  await p.close();

  await reset();
  p = await open(SITE + '/', { wait: 600 });
  await ev(p.c, `document.hasFocus = () => false`, p.isolated()); await sleep(3200);      // as if another window were in front
  const away = await get('ui.lastSeenAt');
  await ev(p.c, `delete document.hasFocus`, p.isolated());
  await p.eval(`window.dispatchEvent(new Event('focus'))`); await sleep(3200);
  check('coming back to a tab with the card open marks updates as seen', away === 1 && (await get('ui.lastSeenAt')) > 1, { away, now: await get('ui.lastSeenAt') });
  await p.close();

  for (const [label, s] of [['card switched off', { enabled: false }], ['card hidden on this site', { hiddenSites: ['localhost'] }]]) {
    await reset(); await setting(s);
    p = await open(SITE + '/', { wait: 3600 });
    check(`${label}: browsing does not clear the toolbar badge`, (await get('ui.lastSeenAt')) === 1);
    if (s.hiddenSites) {
      await setting({ sound: true });
      const iso = p.isolated();
      await ev(p.c, `globalThis.__beeps = 0; globalThis.AudioContext = class { constructor() { globalThis.__beeps++; throw 0; } }; 1`, iso);
      await set({ items: [{ ...fixtures()[0], id: 'fresh:1', firstSeen: Date.now() + 1000 }, ...fixtures()] }); await sleep(400);
      const beeps = await ev(p.c, `globalThis.__beeps`, iso);
      check('no sound on a site where the card is hidden', beeps === 0, beeps);
      await ctl.eval(`chrome.tabs.query({}).then(ts => Promise.all(ts.map(t => chrome.tabs.sendMessage(t.id, { type: 'toggleCard' }).catch(() => {}))))`); await sleep(300);
      check('keyboard shortcut on a hidden site does not minimize the card everywhere', (await get('ui.minimized')) === false);
    }
    await p.close();
  }

  // ---------- v2: interests, For you, Catch me up, Saved, moods ----------
  await reset({ lastPoll: 0 }); await setting({ onboarded: false });
  const named = (extra = []) => [...extra, { ...fixtures()[0], id: 'c1', title: 'Claude learns to paint', source: 'Reuters', trust: 'press', category: 'breaking' }, ...fixtures().map((i) => ({ ...i, source: 'Blog', trust: 'press' }))];
  await set({ items: named() }); await sleep(300);
  p = await open(SITE + '/');
  check('first visit asks what you care about, even before the first news is in', await p.inCard(`r => !!r.querySelector('.picker')`));
  await p.inCard(`r => { for (const k of ['anthropic', 'nvidia', 'research']) r.querySelector('[data-key="' + k + '"]').click(); }`); await sleep(500);
  const fl = (await get('settings')).follows;
  check('three quick taps are all saved', JSON.stringify(fl) === '{"companies":["anthropic","nvidia"],"topics":["research"]}', fl);
  check('notifications are off until you say yes', (await get('settings')).notifications === false && (await p.inCard(`r => r.querySelector('.ask').getAttribute('aria-checked')`)) === 'false');
  const room = await p.inCard(`r => r.querySelector('.picker').getBoundingClientRect().bottom - r.querySelector('.ask').getBoundingClientRect().bottom`);
  check('the notification question is visible without scrolling', room >= 0, room);
  if (process.env.E2E_SHOT) (await import('node:fs')).writeFileSync(process.env.E2E_SHOT, Buffer.from((await p.c.call('Page.captureScreenshot')).result.data, 'base64'));
  await p.inCard(...click('.ask')); await sleep(300);
  check('...and one tap turns them on', (await get('settings')).notifications === true);
  await p.inCard(...click('[data-act="picked"]')); await sleep(400);
  const first = await p.inCard(`r => r.querySelector('.item')?.innerText`);
  check('"For you" says why a story is there', /Claude learns to paint[^]*Because you follow Anthropic/.test(first), first);
  check('"For you" leaves out what you do not follow', !(await p.inCard(`r => [...r.querySelectorAll('.item')].some(i => /Story 0\b/.test(i.innerText))`)));
  await p.close(); p = await open(SITE + '/');
  check('interests are asked only once', await p.inCard(`r => !r.querySelector('.picker') && !!r.querySelector('.hello')`));

  const height = `r => r.querySelector('.card').getBoundingClientRect().height`;
  const h1 = await p.inCard(height);
  await p.inCard(...click('[data-act="catchup"]'));
  const tale = (f) => p.inCard(`r => { const t = r.querySelector('.tale'); return t && { of: t.querySelector('.of')?.textContent, h: t.querySelector('h2').textContent, full: t.querySelectorAll('.bars i.full').length }; }`);
  const t1 = await tale();
  check('Catch me up starts at story 1 of 5', t1?.of === '1 of 5', t1);
  check('the card keeps its size', Math.abs(h1 - await p.inCard(height)) < 1);
  await p.c.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight' }); await sleep(80);
  const t2 = await tale();
  check('→ key goes to the next story', t2?.of === '2 of 5' && t2.h !== t1.h, t2);
  await set({ items: named([{ ...fixtures()[0], id: 'late', title: 'Nvidia news just in', firstSeen: Date.now(), ts: Date.now() }]) }); await sleep(400);
  check('news arriving meanwhile does not move you', (await tale())?.h === t2.h, await tale());
  await p.c.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft' }); await sleep(80);
  check('← key goes back', (await tale())?.h === t1.h);
  // Listen, with a fake voice: it reads, moves on by itself, and stops when told to.
  await ev(p.c, `globalThis.__said = []; globalThis.__cancels = 0; Object.defineProperty(globalThis, 'speechSynthesis', { configurable: true, value: { getVoices: () => [], cancel() { __cancels++; }, speak(u) { __said.push(u.text); if (__said.length < 3) setTimeout(() => u.onend?.(), 60); } } }); 1`, p.isolated());
  await p.inCard(...click('[data-act="tale-listen"]')); await sleep(1500);
  const said = await ev(p.c, `__said`, p.isolated());
  check('Listen reads a story, then moves to the next by itself', said.length === 3 && said[0].startsWith(t1.h) && (await tale())?.of === '3 of 5', { said, t: await tale() });
  await p.inCard(...click('[data-act="tale-next"]')); await sleep(100);
  check('Next while listening reads the new story', (await ev(p.c, `__said.length`, p.isolated())) === 4);
  await p.inCard(...click('[data-act="tale-listen"]')); await sleep(100);
  check('Stop stops the voice', (await ev(p.c, `__cancels`, p.isolated())) >= 2 && await p.inCard(`r => r.querySelector('[data-act="tale-listen"]').getAttribute('aria-pressed') === 'false'`));
  const keep = (await tale()).h;
  await p.inCard(...click('.tale [data-act="save"]')); await sleep(200);
  await p.inCard(...click('[data-act="tale-next"]')); await p.inCard(...click('[data-act="tale-next"]')); await sleep(100);
  check('the last story ends on "all caught up"', /all caught up/i.test((await tale())?.h), await tale());
  await p.inCard(...click('.cta[data-act="tale-close"]')); await sleep(100);
  const cta = () => p.inCard(`r => r.querySelector('[data-act="catchup"]').textContent`);
  check('afterwards the button says you are caught up', /all caught up/i.test(await cta()), await cta());
  await set({ items: [{ ...fixtures()[0], id: 'brandnew', title: 'Nvidia again', firstSeen: Date.now(), ts: Date.now() }, ...named()] }); await sleep(400);
  check('only the story that arrived since is offered next', /Catch me up 1 story/.test(await cta()), await cta());
  await set({ items: [fixtures()[20]] }); await sleep(300);          // the saved story itself is cleaned up
  await p.inCard(...click('[data-key="saved"]'));
  check('a saved story outlives the news clean-up', (await p.inCard(`r => r.querySelector('.item .title')?.textContent`)) === keep);
  await p.inCard(...click('.item [data-act="save"]')); await sleep(200); await p.inCard(...click('[data-act="undo-save"]')); await sleep(200);
  check('removing a saved story can be undone', (await get('ui.saved')).length === 1, await get('ui.saved'));

  const faceNow = () => p.inCard(`r => r.querySelector('.bubble')?.className.replace('bubble ', '').split(' ')[0]`);
  const one = (o) => ({ ...fixtures()[0], source: 'Blog', trust: 'press', firstSeen: Date.now(), ...o });
  await reset({ 'ui.minimized': true, 'ui.lastSeenAt': Date.now() - 5000 });
  const moods = [];
  for (const items of [[one({ seed: true })], [one({ category: 'research' })], [one({ category: 'launch' })], [one({ category: 'launch' }), one({ id: 'o', category: 'outage', status: 'active' })]]) { await set({ items }); await sleep(250); moods.push(await faceNow()); }
  check('Boop: sleepy, curious, excited, and calm (never sad) during a service problem', moods.join() === 'sleepy,curious,excited,curious', moods);
  check('a service problem shows a red mark', await p.inCard(`r => !!r.querySelector('.alert')`));
  await set({ items: fixtures() }); await sleep(300);
  const tell = () => ctl.eval(`chrome.tabs.query({}).then(async ts => { for (const t of ts) { const r = await chrome.tabs.sendMessage(t.id, { type: 'catchUp' }).catch(() => null); if (r) return r; } return null; })`);
  check('popup\'s "Catch me up" opens the stories on the page', (await tell())?.ok === true && !!(await tale()));
  await p.inCard(...click('[data-act="tale-close"]')); await setting({ hiddenSites: ['localhost'] }); await sleep(200);
  check('...and reports back when the card is hidden there', (await tell())?.ok === false);
  await p.close();

  await reset();
  p = await open(SITE + '/strict');
  check('card works and is styled on a site with the strictest security policy', (await p.inCard(`r => getComputedStyle(r.querySelector('.card')).borderRadius`)) === '22px');
  await p.close();
  p = await open(SITE + '/feed.xml'); await p.close();

  // ---------- popup ----------
  // A real page in a real tab. Only "which tab is in front" is replaced, because here the popup itself runs in a tab.
  await reset(); await setting({ hiddenSites: ['site.localhost'] });
  const front = await open(SITE.replace('localhost', 'mail.site.localhost') + '/');
  const frontId = await ctl.eval(`chrome.tabs.query({}).then(async ts => { for (const t of ts) { const r = await chrome.tabs.sendMessage(t.id, { type: 'whichSite' }).catch(() => null); if (r?.host === 'mail.site.localhost') return t.id; } })`);
  check('AI Boop cannot see the addresses of your tabs', await ctl.eval(`chrome.tabs.query({}).then(ts => ts.length > 1 && ts.filter(t => /^http/.test(t.url || '')).length === 0)`));
  p = await open(page('popup/popup.html'), { init: `chrome.tabs.query = async () => [{ id: ${frontId} }];`, wait: 2600 });
  check('popup: still knows which site you are on', (await p.eval(`document.getElementById('host').textContent`)) === 'mail.site.localhost', await p.eval(`document.getElementById('host').textContent`));
  check('popup: "new for you" stays readable after the badge clears', (await p.eval(`document.getElementById('t-new').textContent`)) === '35', await p.eval(`document.getElementById('t-new').textContent`));
  check('popup: site switch agrees with the card on sub-domains of a hidden site', (await p.eval(`document.getElementById('siteOn').checked`)) === false);
  await p.eval(`document.getElementById('siteOn').click()`); await sleep(300);
  check('popup: switching the site back on really shows the card there', !(await get('settings')).hiddenSites.includes('site.localhost') && await front.inCard(`r => r.host.style.display`) === 'block');
  check('popup: "Show on <site>" is one line', await p.eval(`(() => { const b = document.getElementById('host'), t = document.createRange(); t.selectNodeContents(b.previousSibling); return Math.abs(t.getBoundingClientRect().bottom - b.getBoundingClientRect().bottom) < 4; })()`));
  await set({ syncStatus: { state: 'offline' } }); await sleep(200);
  check('popup: fits Chrome\'s 600 px limit without scrolling', (await p.eval(`document.querySelector('.pop').getBoundingClientRect().height`)) < 600, await p.eval(`document.querySelector('.pop').getBoundingClientRect().height`));
  const calm = (await get('items'));
  await set({ items: [...calm, ...['a', 'b'].map((x) => ({ id: 'bad' + x, sourceId: 'status-claude', source: 'Claude', trust: 'official', category: 'outage', status: 'active', title: `Claude: a fairly long description of service problem ${x}`, url: 'https://status.claude.com', ts: Date.now(), firstSeen: Date.now() }))] }); await sleep(700);
  check('popup: still fits during a service problem', (await p.eval(`document.getElementById('outage').hidden`)) === false && (await p.eval(`document.querySelector('.pop').getBoundingClientRect().height`)) < 600, await p.eval(`document.querySelector('.pop').getBoundingClientRect().height`));
  check('labels are bigger than their descriptions', await p.eval(`parseFloat(getComputedStyle(document.querySelector('.lbl')).fontSize) > parseFloat(getComputedStyle(document.querySelector('.lbl small')).fontSize)`));
  await set({ items: calm }); await sleep(400);
  check('popup: says so when offline', /offline/i.test(await p.eval(`document.getElementById('status').textContent`)), await p.eval(`document.getElementById('status').textContent`));
  await p.close();

  await front.close();

  // ---------- daily brief ----------
  const now = Date.now();
  await reset({ items: [...fixtures(), { id: 'old', sourceId: 'status-claude', source: 'Claude', trust: 'official', category: 'outage', status: 'active', title: 'Claude: long outage', url: 'https://status.claude.com', ts: now - 3 * 86400e3, firstSeen: 5 }] });
  p = await open(page('brief/brief.html'), { init: `self.Summarizer = { availability: async () => 'available', create: async () => ({ summarize: () => new Promise(r => setTimeout(() => r('- SUMMARY-OF-24H'), 900)) }) };` });
  check('brief: an outage that is still going on is listed, even if it began days ago', /long outage/.test(await p.eval(`document.getElementById('sections').innerText`)));
  await p.eval(`document.getElementById('summarize').click()`); await sleep(150);
  await set({ items: fixtures() }); await sleep(250);
  check('brief: Summarize cannot be started twice when news arrives meanwhile', await p.eval(`document.getElementById('summarize').disabled`));
  await p.eval(`document.querySelector('[data-day="1"]').click()`); await sleep(1300);
  check('brief: a summary never appears under a different day', await p.eval(`document.getElementById('sum-out').hidden`));
  await setting({ aiProvider: 'off' }); await p.eval(`document.querySelector('[data-day="24h"]').click()`); await sleep(200);
  await p.eval(`document.getElementById('summarize').click()`); await sleep(300);
  check('brief: "AI off" is not reported as "not available on this computer"', !/not available on this computer/.test(await p.eval(`document.getElementById('sum-out').innerText`)));
  await p.close();

  // ---------- AI brief: streaming, the check and the retry, against stand-ins for both services ----------
  const day = [
    { id: 'L', sourceId: 'openai', source: 'OpenAI', trust: 'official', category: 'launch', title: 'Corvana 3 is here', url: 'https://example.com/corvana', ts: now - 60e3, firstSeen: 5 },
    { id: 'O', sourceId: 'status-claude', source: 'Claude', trust: 'official', category: 'outage', status: 'active', title: 'Claude: errors', url: 'https://status.claude.com', ts: now - 60e3, firstSeen: 5 },
    { id: 'B', sourceId: 'verge', source: 'The Verge', trust: 'press', category: 'breaking', title: 'Pellworth buys Nettle', url: 'https://example.com/pell', ts: now - 60e3, firstSeen: 5 },
  ];
  const reply = JSON.stringify({
    headline: 'Corvana 3 is out <img src=x onerror="window.hacked=1">', top_stories: [{ id: 's1', name: 'Corvana', text: 'A new model is out.' }, { id: 's3', name: 'Pellworth', text: 'It bought Nettle.' }],
    outages: [{ id: 's2', name: 'Claude', status: 'ongoing', text: 'Errors are up.' }], for_builders: [], worth_a_look: [] });
  /** Answers the page's requests with a slow stream; window.asked keeps what was sent. */
  const standIn = (replies) => `window.asked = []; const real = window.fetch; window.fetch = async (url, o) => {
    const g = String(url).includes('generativelanguage'); if (!g && !String(url).includes('api.anthropic.com')) return real(url, o);
    const text = ${JSON.stringify(replies)}[window.asked.length]; window.asked.push({ url: String(url), body: o.body });
    const bits = text.match(/[^]{1,24}/g), ev = (x) => new TextEncoder().encode('data: ' + JSON.stringify(x) + '\\n\\n');
    return new Response(new ReadableStream({ async start(c) {
      if (!g) c.enqueue(ev({ type: 'message_start', message: { usage: { input_tokens: 2000 } } }));
      for (const t of bits) { await new Promise(r => setTimeout(r, 60)); c.enqueue(ev(g ? { event_type: 'step.delta', delta: { type: 'text', text: t } } : { type: 'content_block_delta', delta: { type: 'text_delta', text: t } })); }
      if (g) c.enqueue(ev({ event_type: 'interaction.completed', interaction: { status: 'completed', usage: { total_input_tokens: 2000, total_output_tokens: 300, total_thought_tokens: 100 } } }));
      else { c.enqueue(ev({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 400 } })); c.enqueue(ev({ type: 'message_stop' })); }
      c.close(); } })); };`;
  const brief = async (replies, engine, query = '') => { await setting({ aiProvider: 'auto' }); const q = await open(page('brief/brief.html' + query), { init: standIn(replies) }); await q.eval(`(() => { const e = document.getElementById('engine'); e.value = '${engine}'; e.dispatchEvent(new Event('change')); })()`); await sleep(250); return q; };
  const textOf = (q, id) => q.eval(`document.getElementById('${id}').innerText`);
  const finished = async (q) => { for (let i = 0; i < 60 && await q.eval(`document.getElementById('summarize').disabled`); i++) await sleep(100); };
  await reset({ items: day });
  p = await brief([reply], 'gemini'); await p.eval(`document.getElementById('summarize').click()`); await sleep(300);
  check('AI brief: without a key it says which one to add, and still gives a brief', /To use Gemini 3\.8 Flash, add your API key/.test(await textOf(p, 'sum-out')) && (await p.eval('window.asked.length')) === 0, await textOf(p, 'sum-out'));
  await p.close();
  p = await open(page('options/options.html'));
  await p.eval(`for (const [k, v] of [['claude', ' c-key '], ['gemini', 'g-key']]) { const el = document.querySelector('[data-key="' + k + '"]'); el.value = v; el.dispatchEvent(new Event('change')); }`); await sleep(200);
  check('settings: both keys are saved, outside the settings that web pages load', (await get('secret.claudeApiKey')) === 'c-key' && (await get('secret.geminiApiKey')) === 'g-key' && !JSON.stringify(await get('settings')).includes('-key'));
  await p.close();
  for (const [engine, label] of [['claude', 'Claude Haiku 5.5'], ['gemini', 'Gemini 3.8 Flash']]) {
    p = await brief([reply], engine); await p.eval(`document.getElementById('summarize').click()`); await sleep(700);
    const early = await textOf(p, 'sum-out'), working = await p.eval(`document.getElementById('summarize').disabled`);
    check(`AI brief (${label}): words appear while it is still writing`, working && /Corvana/.test(early) && !/Errors are up/.test(early), early);
    await finished(p);
    const end = await textOf(p, 'sum-out'), proof = await textOf(p, 'sum-proof');
    check(`AI brief (${label}): the finished brief is complete`, /A new model is out[^]*It bought Nettle[^]*Errors are up\. Ongoing/.test(end), end);
    check(`AI brief (${label}): shows valid, first try, time and cost`, proof.includes(label) && /✓ Valid JSON[^]*First try[^]*\d\.\d s total[^]*first words in[^]*\$0\.00\d+/.test(proof), proof);
    check(`AI brief (${label}): lines link to the real story; markup from the model stays text`, await p.eval(`document.querySelector('#sum-out li a').href === 'https://example.com/corvana' && !document.querySelector('#sum-out img') && !window.hacked`));
    check(`AI brief (${label}): the key is never in the address`, !(await p.eval('window.asked[0].url')).includes('key'));
    await p.close();
  }
  p = await brief(['{"headline": "Half a', reply], 'claude'); await p.eval(`document.getElementById('summarize').click()`); await finished(p);
  check('AI brief: a broken reply is asked again once, with the error message, and then works', (await p.eval('window.asked.length')) === 2 && /Error message:[^]*not valid JSON/.test(await p.eval('window.asked[1].body')) && /Fixed on the retry/.test(await textOf(p, 'sum-proof')) && /It bought Nettle/.test(await textOf(p, 'sum-out')), await textOf(p, 'sum-proof'));
  await p.close();
  p = await brief(['nope', 'nope'], 'gemini'); await p.eval(`document.getElementById('summarize').click()`); await finished(p);
  check('AI brief: two broken replies end in the quick summary and an honest reason', /Failed the check/.test(await textOf(p, 'sum-proof')) && /two replies that failed the check/.test(await textOf(p, 'sum-out')) && (await p.eval('window.asked.length')) === 2, await textOf(p, 'sum-out'));
  await p.close();
  p = await brief([reply, reply], 'gemini', '?test=retry'); await p.eval(`document.getElementById('summarize').click()`); await finished(p);
  check('AI brief: test mode shows the retry and says it was on purpose', /Fixed on the retry[^]*cut short on purpose/.test(await textOf(p, 'sum-proof')), await textOf(p, 'sum-proof'));
  await p.close();
  p = await brief([reply], 'claude'); await p.eval(`document.getElementById('summarize').click()`); await sleep(500); await p.eval(`document.querySelector('[data-day="1"]').click()`); await sleep(2500);
  check('AI brief: switching the day stops it, and nothing turns up later', await p.eval(`document.getElementById('sum-out').hidden && document.getElementById('sum-proof').hidden`));
  await p.close();
  await set({ 'secret.claudeApiKey': '', 'secret.geminiApiKey': '' }); await setting({ aiProvider: 'auto' });

  // ---------- settings ----------
  p = await open(page('options/options.html'));
  const kept = await p.eval(`(async () => { const el = document.querySelector('[data-cat="research"]'); el.focus(); el.click(); await new Promise(r => setTimeout(r, 400)); const ok = document.activeElement?.dataset.cat === 'research'; document.querySelector('[data-cat="research"]').click(); await new Promise(r => setTimeout(r, 300)); return ok; })()`);
  check('settings: keyboard focus stays on the switch you toggled', kept);
  await p.eval(`(async () => { document.querySelector('[data-src="hn"]').click(); document.querySelector('[data-src="verge"]').click(); await new Promise(r => setTimeout(r, 400)); })()`);
  check('settings: two quick toggles are both saved', JSON.stringify((await get('settings')).disabledSources.toSorted()) === '["hn","verge"]', (await get('settings')).disabledSources);
  await p.eval(`(async () => { document.querySelector('[data-follow="xai"]').click(); document.querySelector('[data-follow="meta"]').click(); await new Promise(r => setTimeout(r, 400)); })()`);
  check('settings: interests can be changed there too', (await get('settings')).follows.companies.join() === 'xai,meta', (await get('settings')).follows);
  await p.eval(`document.getElementById('siteInput').value = 'https://Meet.Google.com:443/abc'; document.getElementById('addSite').requestSubmit()`); await sleep(200);
  await p.eval(`document.getElementById('siteInput').value = 'zoom.us:8080'; document.getElementById('addSite').requestSubmit()`); await sleep(200);
  check('settings: hidden sites are cleaned up to a plain host name', JSON.stringify((await get('settings')).hiddenSites) === '["meet.google.com","zoom.us"]', (await get('settings')).hiddenSites);
  await p.close();

  // ---------- extension reload + Chrome's own error list ----------
  await reset();
  p = await open(SITE + '/');
  await ext.eval(`new Promise(r => chrome.developerPrivate.reload('${EXT}', { failQuietly: true }, () => r(1)))`); await sleep(4500);
  check('after an extension update, old tabs do not keep a dead card', await p.eval(`!document.querySelector('ai-boop-widget')`));
  const errs = await ext.eval(`new Promise(r => chrome.developerPrivate.getExtensionInfo('${EXT}', (i) => r([...(i.runtimeErrors || []), ...(i.manifestErrors || [])].map(e => e.message))))`);
  check('Chrome\'s extension error list is empty', errs.length === 0, errs);
} catch (e) { failed++; console.error('CRASH', e); } finally {
  chromeProc.kill(); server.close();
  await sleep(500); rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
