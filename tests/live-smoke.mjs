// Fetches every real source once and runs it through the production parsers.
// Usage: node tests/live-smoke.mjs
import { SOURCES } from '../src/shared/config.js';
import { requestUrl, parseSource } from '../src/background/sources.js';
import { mergeItems, pruneItems } from '../src/background/store.js';

const now = Date.now();
let all = [];
let failures = 0;
await Promise.all(SOURCES.map(async (src) => {
  const t0 = Date.now();
  try {
    const res = await fetch(requestUrl(src, now), { headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0 Safari/537.36', ...(src.type === 'github' ? { Accept: 'application/vnd.github+json' } : {}) }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = src.type === 'rss' ? await res.text() : await res.json();
    const items = parseSource(src, body, now);
    all.push(...items);
    console.log(`OK   ${src.id.padEnd(18)} ${String(items.length).padStart(3)} items ${String(Date.now() - t0).padStart(5)}ms  ${items[0] ? '· ' + items[0].title.slice(0, 70) : ''}`);
  } catch (e) {
    failures++;
    console.log(`FAIL ${src.id.padEnd(18)} ${e.message}`);
  }
}));
const merged = pruneItems(mergeItems([], all, now).items, now);
const dups = merged.filter((i) => i.alsoOn?.length);
console.log(`\n${all.length} raw items → ${merged.length} after de-dup (${dups.length} merged stories). Failures: ${failures}`);
for (const d of dups.slice(0, 5)) console.log(`  merged: "${d.title.slice(0, 60)}" ← ${d.source} + ${d.alsoOn.join(', ')}`);
process.exit(failures > 3 ? 1 : 0);
