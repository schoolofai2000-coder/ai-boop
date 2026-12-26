// Runs the example questions through the real agent, tools and news, and saves the LLM logs. Run: npm run agent
// Asks for your Gemini key (typing stays hidden). The key is never written to a file.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { askKey } from '../bench/run.mjs';
import { askAgent } from '../src/agent/agent.js';
import { toMarkdown, toolPath } from '../src/agent/log.js';
import { parseSource, requestUrl } from '../src/background/sources.js';
import { mergeItems, pruneItems } from '../src/background/store.js';
import { DEFAULT_SETTINGS, SOURCES } from '../src/shared/config.js';
import { visibleItems } from '../src/shared/view.js';

export const EXAMPLES = [
  { file: '1-service-status.md', question: 'Is ChatGPT, Claude, Perplexity or GitHub down right now? If so, since when?' },
  { file: '2-trending-repo.md', question: 'Which new open-source AI repo is trending this week, and how many stars does it have right now?' },
  { file: '3-watch.md', question: 'Tell me as soon as ChatGPT has a problem.' },
  { file: '4-tool-error.md', question: 'How many GitHub stars does openai/gpt-9-turbo-max have?' },
];

/** The same 30 sources and rules the extension uses, fetched once. */
export async function collectNews(now = Date.now()) {
  const lists = await Promise.all(SOURCES.map(async (src) => {
    try {
      const res = await fetch(requestUrl(src, now), { headers: src.type === 'github' ? { Accept: 'application/vnd.github+json' } : {}, signal: AbortSignal.timeout(15e3) });
      return res.ok ? parseSource(src, src.type === 'rss' ? await res.text() : await res.json(), now) : [];
    } catch { return []; }
  }));
  return visibleItems(pruneItems(mergeItems([], lists.flat(), now).items, now), DEFAULT_SETTINGS);
}

export function readmeTable(rows) {
  return ['| Example question | Tools the agent used, in order | LLM queries | Log |', '|---|---|---|---|',
    ...rows.map((r) => `| ${r.question} | ${r.run ? toolPath(r.run).replace(/[a-z]+(_[a-z]+)+/g, '`$&`') : `did not finish: ${r.error}`} | ${r.run?.queries.length ?? '–'} | ${r.run ? `[log](logs/${r.file})` : '–'} |`)].join('\n');
}

async function main() {
  const apiKey = await askKey('GEMINI_API_KEY', 'Gemini');
  if (!apiKey) { console.error('No key given. Nothing was run.'); process.exit(1); }
  process.stdout.write('Collecting the news… ');
  const news = await collectNews();
  console.log(`${news.length} stories.`);
  const root = new URL('../', import.meta.url), rows = [];
  mkdirSync(new URL('logs/', root), { recursive: true });
  for (const { file, question } of EXAMPLES) {
    console.log(`\n${question}`);
    let watches = [];           // a script can't notify you, so its watches end with it
    const env = { fetch, items: async () => news, updateWatches: async (fn) => (watches = fn(watches)) };
    const on = (e) => {
      if (e.type === 'waiting') console.log(`  … ${e.message.split('. ')[0]}, trying again in ${e.ms / 1000} s`);
      if (e.type === 'result') console.log(`  ${e.call.ok ? '✓' : '✗'} ${e.call.name}(${JSON.stringify(e.call.args)})`);
    };
    try {
      const run = await askAgent({ question, apiKey, env, on });
      console.log(`  → ${run.answer}`);
      const note = 'Made with `npm run agent`: the extension\'s own agent and tools, on live data.' + (watches.length ? ' The watch in this log ended with the script; in the extension it keeps running.' : '');
      writeFileSync(new URL(`logs/${file}`, root), toMarkdown([run], { note }));
      rows.push({ file, question, run });
    } catch (e) {
      console.log(`  ✗ ${e.message}`);
      if (e.code === 'KEY') process.exit(1);
      rows.push({ file, question, error: e.message.split('. ')[0] });
    }
  }
  if (!rows.some((r) => r.run)) { console.error('\nNo question was answered, so the README was not changed.'); process.exit(1); }
  const readme = new URL('README.md', root), text = readFileSync(readme, 'utf8');
  writeFileSync(readme, text.replace(/(<!-- agent:start -->)[^]*(<!-- agent:end -->)/, (_, a, b) => `${a}\nRun on ${new Date().toISOString().slice(0, 10)} with Gemini 3.5 Flash-Lite.\n\n${readmeTable(rows)}\n${b}`));
  console.log('\nSaved to logs/ and the README.');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(`\n${e.message}`); process.exit(1); });
