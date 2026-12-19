// Tests for the v1.1 sources: papers, dev/infra, curators, HF Spaces.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSource } from '../src/background/sources.js';
import { SOURCES, CATEGORIES, CATEGORY_ORDER, DEFAULT_SETTINGS } from '../src/shared/config.js';
import { quickSummary, digestText } from '../src/brief/summarize.js';

const now = Date.parse('2026-12-12T06:00:00Z');
const src = (id) => SOURCES.find((s) => s.id === id);
const rss = (items) => `<?xml version="1.0"?><rss><channel>${items.map((i) =>
  `<item><title>${i.title}</title><link>${i.link}</link><description>${i.desc}</description><pubDate>${new Date(now - 3600e3).toUTCString()}</pubDate></item>`).join('')}</channel></rss>`;

test('every source points at a known category, and every category is on by default', () => {
  for (const s of SOURCES) assert.ok(CATEGORIES[s.category], `${s.id} → ${s.category}`);
  for (const c of Object.keys(CATEGORIES)) assert.equal(DEFAULT_SETTINGS.categories[c], true, c);
  assert.equal(new Set(SOURCES.map((s) => s.id)).size, SOURCES.length, 'source ids are unique');
  assert.equal(CATEGORY_ORDER[0], 'launch');
});

test('arXiv: keeps only brand-new submissions; abstracts are used for filtering, not stored', () => {
  const xml = rss([
    { title: 'A new paper on LLM inference', link: 'https://arxiv.org/abs/2612.00001', desc: 'arXiv:2612.00001v1 Announce Type: new Abstract: We study LLM serving.' },
    { title: 'An old paper, revised', link: 'https://arxiv.org/abs/2601.00002', desc: 'arXiv:2601.00002v3 Announce Type: replace Abstract: LLM stuff.' },
    { title: 'Cross-listed paper', link: 'https://arxiv.org/abs/2612.00003', desc: 'arXiv:2612.00003v1 Announce Type: cross Abstract: LLM stuff.' },
  ]);
  const items = parseSource(src('arxiv-ai'), xml, now);
  assert.deepEqual(items.map((i) => i.title), ['A new paper on LLM inference']);
  assert.equal(items[0].summary, undefined);
  assert.equal(items[0].category, 'research');
});

test('arXiv q-fin: only AI-related papers', () => {
  const xml = rss([
    { title: 'Option pricing with neural networks', link: 'https://arxiv.org/abs/2612.1', desc: 'arXiv:2612.1v1 Announce Type: new Abstract: x' },
    { title: 'Bond yields in 1970s Europe', link: 'https://arxiv.org/abs/2612.2', desc: 'arXiv:2612.2v1 Announce Type: new Abstract: econometrics.' },
  ]);
  assert.deepEqual(parseSource(src('arxiv-qfin'), xml, now).map((i) => i.title), ['Option pricing with neural networks']);
});

test('HF Daily Papers: top papers by upvotes, linked to the HF paper page', () => {
  const json = [
    { title: 'Small paper', publishedAt: new Date(now - 3600e3).toISOString(), paper: { id: '2612.1', upvotes: 3 } },
    { title: 'Big paper', publishedAt: new Date(now - 7200e3).toISOString(), numComments: 4, paper: { id: '2612.2', upvotes: 120 } },
    { title: 'Ancient paper', publishedAt: '2026-01-01T00:00:00Z', paper: { id: '2601.9', upvotes: 999 } },
  ];
  const items = parseSource(src('hf-papers'), json, now);
  assert.deepEqual(items.map((i) => i.title), ['Big paper', 'Small paper']);
  assert.equal(items[0].url, 'https://huggingface.co/papers/2612.2');
  assert.match(items[0].meta, /120 upvotes · 4 comments/);
  assert.equal(items[0].hot, true);
});

test('HF Spaces and vLLM releases parse; release titles get a product prefix once', () => {
  const spaces = parseSource(src('hf-spaces'), [{ id: 'org/cool-demo', likes: 1500, sdk: 'gradio', trendingScore: 80, createdAt: new Date(now - 3 * 86400e3).toISOString() }], now);
  assert.equal(spaces[0].url, 'https://huggingface.co/spaces/org/cool-demo');
  assert.equal(spaces[0].rankTs, now);
  const atom = `<feed><entry><title>v0.35.0</title><link rel="alternate" href="https://github.com/vllm-project/vllm/releases/tag/v0.35.0"/><updated>${new Date(now - 3600e3).toISOString()}</updated></entry>
    <entry><title>vLLM v0.34.2</title><link rel="alternate" href="https://github.com/vllm-project/vllm/releases/tag/v0.34.2"/><updated>${new Date(now - 7200e3).toISOString()}</updated></entry></feed>`;
  assert.deepEqual(parseSource(src('vllm-releases'), atom, now).map((i) => i.title), ['vLLM v0.35.0', 'vLLM v0.34.2']);
});

test('quick summary covers the new sections and never crashes on unknown categories', () => {
  const items = [
    { category: 'launch', source: 'Anthropic', title: 'Claude update', ts: now },
    { category: 'tools', source: 'vLLM', title: 'vLLM v0.35.0', ts: now },
    { category: 'research', source: 'HF Daily Papers', title: 'Big paper', score: 120, ts: now },
    { category: 'curators', source: 'Simon Willison', title: 'A post', ts: now },
    { category: 'mystery', source: 'X', title: 'Unknown category item', ts: now },
  ];
  const md = quickSummary(items);
  assert.match(md, /## For builders[\s\S]*vLLM v0\.35\.0[\s\S]*Big paper/);
  assert.match(md, /## Worth a look[\s\S]*A post/);
  assert.doesNotThrow(() => digestText(items));
});
