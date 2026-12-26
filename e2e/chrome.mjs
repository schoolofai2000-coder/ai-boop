// Starts a separate headless Chrome with a throwaway profile, a local test site and no outside network. Shared by the e2e checks.
// macOS Chrome path by default; override with CHROME=/path/to/chrome
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const EXT_DIR = process.env.EXT_DIR || join(dirname(fileURLToPath(import.meta.url)), '..');     // or an unpacked store package
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9400 + (process.pid % 600);          // two checks can run side by side
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0, passed = 0;
export const check = (name, ok, info = '') => { ok ? passed++ : failed++; console.log(`${ok ? '✔' : '✖'} ${name}${ok || info === '' ? '' : `  → ${JSON.stringify(info)}`}`); };

// ---------- local pages ----------
export const server = createServer((req, res) => {
  if (req.url === '/feed.xml') return res.writeHead(200, { 'content-type': 'text/xml' }).end('<?xml version="1.0"?><note><a>1</a></note>');
  const strict = req.url === '/strict';
  res.writeHead(200, { 'content-type': 'text/html', ...(strict ? { 'content-security-policy': "default-src 'none'; require-trusted-types-for 'script'; trusted-types 'none'" } : {}) });
  res.end('<!doctype html><title>t</title><body style="height:3000px"><p>hello</p></body>');
}).listen(0);
export const SITE = `http://localhost:${server.address().port}`;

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
export const ev = async (c, expression, contextId) => {
  const r = await c.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, ...(contextId ? { contextId } : {}) });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'eval failed');
  return r.result?.result?.value;
};
for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/json/version'); break; } catch { await sleep(250); } }
export const browser = await connect((await (await fetch(BASE + '/json/version')).json()).webSocketDebuggerUrl);

export async function open(url, { init, focus = true, wait = 900 } = {}) {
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
export const click = (sel) => [`(r, s) => { const el = r.querySelector(s); if (!el) return 'missing'; el.click(); return 'ok'; }`, sel];

/** Prints the totals, closes this Chrome and removes its profile. */
export async function finish(crash) {
  if (crash) { failed++; console.error('CRASH', crash); }
  chromeProc.kill(); server.close();
  await sleep(500); rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
