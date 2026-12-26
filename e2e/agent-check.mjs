// End-to-end check of Ask Boop in real Chrome. Gemini, GitHub and the status pages are stand-ins. Run: npm run e2e:agent
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXT_DIR, SITE, browser, check, click, finish, open, sleep } from './chrome.mjs';

// Runs inside the page: answers like Gemini would, step by step, and records what was sent.
const standIn = (turns, { delay = 150 } = {}) => `window.sent = []; const turns = ${JSON.stringify(turns)}; const real = window.fetch;
  window.fetch = async (url, o = {}) => { const u = String(url), json = (b, s = 200) => new Response(JSON.stringify(b), { status: s });
    if (u.includes('googleapis')) { sent.push(JSON.parse(o.body)); const t = turns[sent.length - 1];
      await new Promise((ok, no) => { setTimeout(ok, ${delay}); o.signal?.addEventListener('abort', () => no(new DOMException('x', 'AbortError'))); });
      if (t.http) return json({ error: { message: t.message } }, t.http);
      return json({ status: 'completed', steps: t, usage: { total_input_tokens: 900, total_output_tokens: 40, total_thought_tokens: 10 } }); }
    if (u.includes('api.github.com/repos/zed/agent')) return json({ full_name: 'zed/agent', stargazers_count: 2600, forks_count: 9, open_issues_count: 1, created_at: new Date(Date.now() - 10 * 864e5).toISOString(), html_url: 'https://github.com/zed/agent' });
    if (u.includes('api.github.com')) return json({}, 404);
    if (u.includes('status.openai.com')) return json({ status: { indicator: 'major' }, components: [], incidents: [{ id: 'i', name: 'Elevated <b>errors</b>', status: 'investigating', impact: 'major', created_at: new Date(Date.now() - 130 * 6e4).toISOString() }] });
    if (u.includes('/api/v2/summary.json')) return json({ status: { indicator: 'none' }, components: [], incidents: [] });
    return real(url, o); };`;
const call = (id, name, args) => ({ type: 'function_call', id, name, arguments: { reason: `Reason ${id}.`, ...args } });
const thought = { type: 'thought', signature: 'sig', summary: [{ type: 'text', text: 'I will find the repo first.' }] };
const say = (text) => ({ type: 'model_output', content: [{ type: 'text', text }] });

try {
  const ext = await open('chrome://extensions');
  await ext.eval(`new Promise(r => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }, () => r(1)))`);
  const { result: { id: EXT } } = await browser.call('Extensions.loadUnpacked', { path: EXT_DIR });
  await sleep(2000);
  const page = (p) => `chrome-extension://${EXT}/src/${p}`;
  const ctl = await open(page('options/options.html'));
  const set = (o) => ctl.eval(`chrome.storage.local.set(${JSON.stringify(o)})`);
  const get = (k) => ctl.eval(`chrome.storage.local.get(${JSON.stringify(k)}).then(d => d[${JSON.stringify(k)}])`);
  const now = Date.now();
  await set({ settings: { ...(await get('settings')), onboarded: true }, items: [
    { id: 'gh1', sourceId: 'github', source: 'GitHub', trust: 'community', category: 'opensource', title: 'zed/agent — a small agent', url: 'https://github.com/zed/agent', ts: now - 36e5, firstSeen: now, score: 2500, meta: '2.5k ★ · Python' },
    { id: 'l1', sourceId: 'openai', source: 'OpenAI', trust: 'official', category: 'launch', title: 'Introducing a model', url: 'https://openai.com/x', ts: now - 36e5, firstSeen: now }] });
  const shot = async (p, name) => { if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, name), Buffer.from((await p.c.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })).result.data, 'base64')); };
  const text = (p, sel) => p.eval(`document.querySelector(${JSON.stringify(sel)})?.innerText || ''`);
  const ask = (p, q) => p.eval(`(() => { document.getElementById('q').value = ${JSON.stringify(q)}; document.getElementById('form').requestSubmit(); })()`);
  const done = async (p) => { for (let i = 0; i < 80 && !(await p.eval(`document.getElementById('stop').hidden`)); i++) await sleep(100); await sleep(100); };

  // ---------- ways in ----------
  let p = await open(SITE + '/');
  const targets = async () => (await browser.call('Target.getTargets')).result.targetInfos.filter((t) => t.url.includes('agent/ask.html'));
  check('card: the Ask button is there', (await p.inCard(...click('[data-act="ask"]'))) === 'ok'); await sleep(700);
  check('card: Ask Boop opens the agent page', (await targets()).length === 1);
  const foot = await p.inCard(`r => { const f = r.querySelector('.foot'); const at = (el) => el.getBoundingClientRect(); return [at(f.firstElementChild).left - at(f).left, at(f).right - at(f.lastElementChild).right, f.firstElementChild.scrollWidth - f.firstElementChild.clientWidth]; }`);
  check('card: the footer still fits, with even margins', Math.abs(foot[0] - foot[1]) < 1.5 && foot[2] <= 0, foot);
  await shot(p, 'card.png'); await p.close();
  p = await open(page('popup/popup.html')); await p.eval(`document.getElementById('ask').click()`); await sleep(600);
  check('popup: Ask Boop opens it too', (await targets()).length === 2);
  for (const t of await targets()) await browser.call('Target.closeTarget', { targetId: t.targetId });
  await p.close();

  // ---------- no key ----------
  p = await open(page('agent/ask.html'));
  check('without a key: says what to do, and asking is off', await p.eval(`!document.getElementById('nokey').hidden && document.getElementById('send').disabled && document.getElementById('q').disabled`));
  await set({ 'secret.geminiApiKey': 'test-key' }); await sleep(200);
  check('adding a key in Settings switches the page on by itself', await p.eval(`document.getElementById('nokey').hidden && !document.getElementById('send').disabled`));
  await shot(p, 'start.png'); await p.close();

  // ---------- the reasoning chain ----------
  p = await open(page('agent/ask.html'), { init: standIn([
    [thought, call('c1', 'search_ai_news', { query: '', kind: 'github_repos', days: 7 })],
    [{ type: 'thought', signature: 's2' }, call('c2', 'get_github_repo_stats', { repo: 'agent' })],
    [call('c3', 'get_github_repo_stats', { repo: 'zed/agent' })],
    [say('zed/agent has 2,600 stars <img src=x onerror="window.hacked=1">.')],
    [call('c4', 'create_watch', { type: 'github_stars', target: 'zed/agent', threshold: 3000 })],
    [say('I will tell you.')]]) });
  await p.eval(`document.querySelectorAll('#examples button')[1].click()`); await sleep(100);
  check('while it works: the query shows, Stop is offered', /Query 1/.test(await text(p, '#chat')) && await p.eval(`!document.getElementById('stop').hidden && document.getElementById('send').hidden`));
  await done(p);
  const chain = await text(p, '#chat');
  const order = ['Which new open-source', 'Query 1', 'I will find the repo first.', 'Reason c1.', 'search_ai_news', '1 story: zed/agent', 'Query 2', 'sent the whole history, 4 steps', 'Error', 'not a full repository name', 'Query 3', 'zed/agent: 2,600 stars', 'Query 4', 'zed/agent has 2,600 stars'].map((x) => chain.indexOf(x));
  check('every query, reason, tool call and result is shown in order', order.every((x, i) => x > (order[i - 1] ?? -1)), order);
  check('each query carries everything before it', (await p.eval(`sent.map(b => b.input.length).join()`)) === '1,4,7,9', await p.eval(`sent.map(b => b.input.length).join()`));
  check('text from the model or the web is never run as HTML', await p.eval(`!window.hacked && !document.querySelector('#chat img')`));
  await shot(p, 'chain.png');

  await ask(p, 'Tell me when it has 3000'); await done(p);
  check('a follow-up continues the same conversation', (await p.eval(`sent[4].input.length`)) === 11 && (await p.eval(`sent[4].input.at(-1).content[0].text`)) === 'Tell me when it has 3000');
  check('the new watch is saved and listed', (await get('watches'))?.[0]?.threshold === 3000 && /When zed\/agent reaches 3,000 stars/.test(await text(p, '#watches')));
  await p.eval(`(() => { window.logged = null; URL.createObjectURL = (b) => { b.text().then(t => window.logged = t); return 'blob:x'; }; HTMLAnchorElement.prototype.click = function () { window.savedAs = this.download; }; document.getElementById('savelog').click(); })()`); await sleep(200);
  const log = await p.eval(`window.logged`);
  check('Export log holds both questions with every call and result', /Tools used:\*\* search_ai_news → get_github_repo_stats → get_github_repo_stats/.test(log) && /Tell me when it has 3000/.test(log) && !/test-key/.test(log) && /\.md$/.test(await p.eval(`window.savedAs`)), log?.slice(0, 200));
  await shot(p, 'watch.png');
  await p.eval(`document.querySelector('[data-test]').click()`); await sleep(400);
  const shown = await ctl.eval(`new Promise(r => chrome.notifications.getAll(n => r(Object.keys(n).length)))`);
  check('Test alert shows a Chrome notification', shown === 1, shown);
  await p.eval(`document.querySelector('[data-remove]').click()`); await sleep(200);
  check('a watch can be removed', (await get('watches')).length === 0 && /None yet/.test(await text(p, '#watches')));
  await p.eval(`document.getElementById('fresh').click()`);
  check('Start over clears the conversation', await p.eval(`!document.getElementById('chat').childElementCount && !document.getElementById('intro').hidden`));
  await p.close();

  // ---------- trouble ----------
  p = await open(page('agent/ask.html'), { init: standIn([[call('a', 'check_service_status', { service: 'chatgpt' }), call('b', 'check_service_status', { service: 'claude' })], [say('ChatGPT has a problem.')], { http: 400, message: 'API key not valid.' }, [say('Fine again.')], [say('never')]]) });
  await ask(p, 'Down?'); await done(p);
  check('two services checked in one step, with how long the problem has lasted', /ChatGPT \/ OpenAI: Elevated <b>errors<\/b>, for 2 h 10 min/.test(await text(p, '#chat')) && /Claude is working normally/.test(await text(p, '#chat')), await text(p, '#chat'));
  await ask(p, 'Bad key'); await done(p);
  check('a rejected key is explained', /Google rejected this API key/.test(await text(p, '#chat')));
  await ask(p, 'Again'); await done(p);
  check('a failed question leaves the conversation usable', /Fine again/.test(await text(p, '#chat')) && !(await p.eval(`JSON.stringify(sent.at(-1)).includes('Bad key')`)));
  await ask(p, 'Stop me'); await sleep(40); await p.eval(`document.getElementById('stop').click()`); await done(p);
  check('Stop stops', /Stopped\./.test(await text(p, '#chat')) && !/never/.test(await text(p, '#chat')));
  await p.close();

  p = await open(page('agent/ask.html'), { init: standIn([[say('ok')]]) });
  await p.c.call('Emulation.setDeviceMetricsOverride', { width: 420, height: 800, deviceScaleFactor: 1, mobile: false }); await ask(p, 'Hi'); await done(p);
  check('fits a narrow window', await p.eval(`document.documentElement.scrollWidth <= 420`), await p.eval(`document.documentElement.scrollWidth`));
  await p.close();

  const errs = await ext.eval(`new Promise(r => chrome.developerPrivate.getExtensionInfo('${EXT}', (i) => r([...(i.runtimeErrors || []), ...(i.manifestErrors || [])].map(e => e.message))))`);
  check('Chrome\'s extension error list is empty', errs.length === 0, errs);
  await finish();
} catch (e) { await finish(e); }
