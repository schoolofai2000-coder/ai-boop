// End-to-end: runs the real service worker against live sources with a mocked chrome.* API.
import { createChromeMock } from './chrome-mock.mjs';
const m = createChromeMock();
globalThis.chrome = m.chrome;
await import('../src/background/service-worker.js');

const sendMessage = (msg) => new Promise((resolve) => {
  for (const fn of [m.chrome.runtime.onMessage]) {} // eslint
  m.fire('onMessage', msg, {}, resolve);
});

await m.fire('onInstalled', { reason: 'install' });
await sendMessage({ type: 'refresh' });   // waits for the install poll (single-flight) to finish
const d = m.chrome.storage.local.data;
const failing = Object.entries(d.sourceState).filter(([, s]) => s.lastError);
console.log(`1st poll: ${d.items.length} items, ${Object.keys(d.sourceState).length} sources, failing: ${failing.map(([k, s]) => k + ' ' + s.lastError).join(', ') || 'none'}`);
console.log(`   seeded (not "new"): ${d.items.filter((i) => i.seed).length}/${d.items.length}; badge="${m.badge.text}"; notifications=${m.notifications.length}; welcome tab=${m.tabsCreated[0]?.includes('welcome')}`);

// 2nd poll: conditional requests should mostly come back 304 / unchanged and add nothing.
const realNow = Date.now; Date.now = () => realNow() + 60e3;   // a minute later (Refresh skips what was fetched seconds ago)
await sendMessage({ type: 'refresh' });
Date.now = realNow;
const notMod = Object.values(d.sourceState).filter((s) => s.notModified).length;
console.log(`2nd poll: ${d.items.length} items, ${notMod} sources answered 304 Not Modified, badge="${m.badge.text}"`);

// Simulate a brand-new official launch arriving → must count as new, badge + notification.
const { mergeItems } = await import('../src/background/store.js');
const now = Date.now();
const fresh = { id: 'openai:test', sourceId: 'openai', source: 'OpenAI', category: 'launch', title: 'Introducing a test model', url: 'https://openai.com/index/test', ts: now };
d.items = mergeItems(d.items, [fresh], now).items;
await m.chrome.storage.local.set({ 'ui.lastSeenAt': now - 1 });
await new Promise((r) => setTimeout(r, 20));   // let the badge + tooltip update finish
console.log(`after new item: badge="${m.badge.text}" title="${m.badge.title}"`);

// Settings change: disabling a category removes it from the badge count.
await m.chrome.storage.local.set({ settings: { ...d.settings, categories: { ...d.settings.categories, launch: false } } });
await new Promise((r) => setTimeout(r, 200));      // the badge is recalculated in the background
console.log(`launches hidden: badge="${m.badge.text}"`);
process.exit(0);
