// Makes the Chrome Web Store images from the real extension with live news. Run: npm run shots
// EXT_DIR=/path tests an unpacked store package instead of this folder.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { face } from '../src/shared/face.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'), EXT_DIR = process.env.EXT_DIR || ROOT;
const OUT = join(ROOT, '..', 'store'); mkdirSync(join(OUT, 'screenshots'), { recursive: true });
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9700 + Math.floor(Math.random() * 200), BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = mkdtempSync(join(tmpdir(), 'boop-shots-')), shots = {};

const server = createServer((req, res) => {
  const name = req.url.slice(1);
  if (shots[name]) return res.writeHead(200, { 'content-type': 'image/png' }).end(shots[name]);
  res.writeHead(200, { 'content-type': 'text/html' }).end(scenes[name] || '<!doctype html><title>t</title><body>');
}).listen(0);
const SITE = `http://localhost:${server.address().port}/`;
const proc = spawn(CHROME, ['--headless=new', `--user-data-dir=${tmp}`, `--remote-debugging-port=${PORT}`, '--no-first-run', '--enable-unsafe-extension-debugging', '--window-size=1280,860', 'about:blank'], { stdio: 'ignore' });

function connect(url) {
  const ws = new WebSocket(url), pending = new Map(); let id = 0;
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  const call = (method, params = {}) => new Promise((res) => { pending.set(++id, res); ws.send(JSON.stringify({ id, method, params })); });
  return new Promise((r) => (ws.onopen = () => r({ call })));
}
for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/json/version'); break; } catch { await sleep(250); } }
const browser = await connect((await (await fetch(BASE + '/json/version')).json()).webSocketDebuggerUrl);
async function open(url, { w = 1280, h = 800, dpr = 1, scheme = 'dark', wait = 1500 } = {}) {
  const { result: { targetId } } = await browser.call('Target.createTarget', { url: 'about:blank' }); await sleep(200);
  const c = await connect((await (await fetch(BASE + '/json/list')).json()).find((x) => x.id === targetId).webSocketDebuggerUrl);
  await c.call('Page.enable'); await c.call('DOM.enable'); await c.call('Emulation.setFocusEmulationEnabled', { enabled: true });
  await c.call('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: false });
  await c.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
  await c.call('Page.navigate', { url }); await sleep(wait);
  const card = async (fn, arg) => {
    const { result } = await c.call('DOM.getDocument', { depth: -1, pierce: true }); let root;
    (function walk(n) { if (n.nodeName?.toLowerCase() === 'ai-boop-widget') root = n.shadowRoots?.[0]; for (const k of n.children || []) walk(k); })(result.root);
    const { result: { object } } = await c.call('DOM.resolveNode', { backendNodeId: root.backendNodeId });
    const r = await c.call('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: `function (a) { return (${fn})(this, a); }`, arguments: [{ value: arg ?? null }], returnByValue: true });
    if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description);
    return r.result.result.value;
  };
  const ev = async (e) => (await c.call('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result.result.value;
  const png = async (clip) => Buffer.from((await c.call('Page.captureScreenshot', clip ? { clip: { ...clip, scale: 1 } } : {})).result.data, 'base64');
  return { ev, card, png, click: async (s) => { await card('(r, s) => r.querySelector(s).click()', s); await sleep(500); }, close: () => browser.call('Target.closeTarget', { targetId }),
    grab: async () => png(await card(`r => { const b = r.querySelector('.card').getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; }`)) };
}

// ---------- the composed pages ----------
const coin = (mood, size, alert) => `<span class="coin" style="width:${size}px;height:${size}px">${face(mood)}${alert ? `<b style="width:${size * .3}px;height:${size * .3}px;font-size:${size * .21}px">!</b>` : ''}</span>`;
const pageOf = (body, { dark = false, w = 1280, h = 800 } = {}) => `<!doctype html><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; } body { width: ${w}px; height: ${h}px; overflow: hidden; font: 25px/1.4 -apple-system, system-ui, sans-serif; color: ${dark ? '#f5f5f7' : '#1d1d1f'}; background: ${dark ? '#000' : '#f5f5f7'}; display: flex; align-items: center; -webkit-font-smoothing: antialiased; }
  h1 { font-size: 64px; font-weight: 700; line-height: 1.06; letter-spacing: -.03em; text-wrap: balance; } p { margin-top: 18px; color: ${dark ? '#a1a1a6' : '#6e6e73'}; text-wrap: balance; }
  .left { width: 620px; padding: 0 40px 0 80px; } .card { display: block; height: 720px; border-radius: 29px; box-shadow: 0 40px 90px -30px rgba(0,0,0,.35), 0 0 0 1px ${dark ? 'rgba(255,255,255,.14)' : 'rgba(0,0,0,.06)'}; }
  .coin { position: relative; display: inline-grid; place-items: center; border-radius: 50%; color: #fff; background: radial-gradient(circle at 32% 18%, #6b6b70 0%, #38383b 42%, #1c1c1e 100%); box-shadow: inset 0 1px 2px rgba(255,255,255,.35); } .face { width: 100%; height: 100%; }
  .coin b { position: absolute; right: 0; bottom: 0; display: grid; place-items: center; border-radius: 50%; background: #e30013; color: #fff; box-shadow: 0 0 0 7px ${dark ? '#000' : '#f5f5f7'}; }
</style><body>${body}</body>`;
const withCard = (img, mood, title, text, opt) => pageOf(`<div class="left">${coin(mood, 88)}<h1 style="margin-top:28px">${title}</h1><p>${text}</p></div><img class="card" style="margin-left:70px" src="/${img}">`, opt);
const moodCell = (mood, name, text, alert) => `<div style="width:25%;text-align:center">${coin(mood, 184, alert)}<h1 style="font-size:34px;letter-spacing:-.02em;margin-top:30px">${name}</h1><p style="margin-top:6px;font-size:22px">${text}</p></div>`;
const scenes = {
  1: withCard('you-light', 'curious', 'AI news, made for you', 'Follow companies and topics. Every story says why it’s there.'),
  2: withCard('tale', 'excited', 'Catch up in about 30 seconds', 'Five stories, one at a time. Read them or listen.'),
  3: pageOf(`<div style="width:100%;padding:0 50px"><h1 style="text-align:center;margin-bottom:76px">One look tells you</h1><div style="display:flex">${moodCell('sleepy', 'Sleepy', 'All quiet')}${moodCell('curious', 'Curious', 'News for you')}${moodCell('excited', 'Excited', 'A new launch')}${moodCell('curious', 'Heads up', 'A service has problems', true)}</div></div>`),
  4: withCard('all', 'curious', '30 sources, one calm card', 'Launches, papers, open source, outages and more. Each story once.'),
  5: withCard('you-dark', 'sleepy', 'Private, and easy on the eyes', 'No account, no ads, no tracking. Light and dark.', { dark: true }),
  promo: pageOf(`<div style="width:100%;display:flex;align-items:center;justify-content:center;gap:24px">${coin('excited', 120)}<div><h1 style="font-size:46px">AI Boop</h1><p style="font-size:19px;margin-top:4px">What’s new in AI</p></div></div>`, { w: 440, h: 280 }),
};

try {
  const ext = await open('chrome://extensions');
  await ext.ev(`new Promise(r => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }, () => r(1)))`);
  const { result: { id: EXT } } = await browser.call('Extensions.loadUnpacked', { path: EXT_DIR });
  await sleep(20000);                                    // first live fetch
  const ctl = await open(`chrome-extension://${EXT}/src/options/options.html`);
  await ctl.ev(`chrome.storage.local.get(['settings', 'items']).then(({ settings, items }) => {
    const five = new Set([...items].sort((a, b) => b.ts - a.ts).slice(0, 6).map(i => i.id));        // as if these arrived since the last look.
    // Outages are switched off: another company's bad day shouldn't become our store picture.
    return chrome.storage.local.set({ settings: { ...settings, onboarded: true, categories: { ...settings.categories, outage: false }, follows: { companies: ['openai', 'anthropic', 'google'], topics: ['opensource'] } }, items: items.map(i => five.has(i.id) ? { ...i, seed: false } : i) }); })`);
  for (const scheme of ['dark', 'light']) {
    await ctl.ev(`chrome.storage.local.set({ 'ui.lastSeenAt': 1, 'ui.caughtUp': null })`); await sleep(500);
    const w = await open(SITE, { w: 420, h: 600, dpr: 3, scheme });
    shots[`you-${scheme}`] = await w.grab();
    if (scheme === 'light') {
      await w.click('[data-key="all"]'); shots.all = await w.grab();
      await w.click('[data-act="catchup"]'); shots.tale = await w.grab();
    }
    await w.close();
  }
  for (const [n, name] of [[1, '1-for-you'], [2, '2-catch-me-up'], [3, '3-moods'], [4, '4-everything'], [5, '5-private-and-light']]) {
    await ctl.ev(`chrome.storage.local.get('settings').then(({ settings }) => chrome.storage.local.set({ settings: { ...settings, enabled: false } }))`);
    const p = await open(SITE + n); writeFileSync(join(OUT, 'screenshots', name + '.png'), await p.png()); await p.close();
  }
  const promo = await open(SITE + 'promo', { w: 440, h: 280 }); writeFileSync(join(OUT, 'promo-440x280.png'), await promo.png());
  const d = await ctl.ev(`chrome.storage.local.get(['items', 'sourceState']).then(d => ({ items: d.items.length, failing: Object.entries(d.sourceState).filter(([, s]) => s.lastError).map(([k, s]) => k + ' ' + s.lastError) }))`);
  const errs = await ext.ev(`new Promise(r => chrome.developerPrivate.getExtensionInfo('${EXT}', (i) => r([...(i.runtimeErrors || []), ...(i.manifestErrors || [])].map(e => e.message))))`);
  console.log('live:', JSON.stringify(d), '| Chrome errors:', JSON.stringify(errs));
} finally { proc.kill(); server.close(); await sleep(500); rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); }
process.exit(0);
