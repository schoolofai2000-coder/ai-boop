// Runs the baseline task set on both models with the extension's own AI code, and writes the results table.
//
//   npm run bench                 asks for your API keys (typing stays hidden; Enter skips one), then runs
//                                 every model you have a key for. A free Gemini key alone runs two models.
//   npm run bench -- --runs 3     repeats every task three times, for steadier numbers
//
// Keys can also come from ANTHROPIC_API_KEY and GEMINI_API_KEY. They are only used for the requests:
// never printed, never written to a file. This makes real requests, which cost a little real money.
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { MODELS, keyFor } from '../src/ai/models.js';
import { writeBrief } from '../src/ai/write-brief.js';
import { scoreBrief } from './score.mjs';

const file = (name) => fileURLToPath(new URL(name, import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (n, of) => (of ? `${Math.round((100 * n) / of)}% (${n}/${of})` : 'n/a');
const median = (a) => { const s = a.filter((x) => x != null).sort((x, y) => x - y), m = s.length >> 1; return !s.length ? null : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const sec = (ms) => (ms == null ? 'n/a' : `${(ms / 1000).toFixed(1)} s`);
const usd = (n) => (n == null ? 'n/a' : `$${n.toFixed(5)}`);

/** One task on one model. Waiting out a rate limit is not counted as latency; it is noted instead. */
export async function runTask(model, task, apiKey, waits = [20e3, 40e3]) {
  let waited = 0;
  for (;;) {
    try {
      const r = await writeBrief({ model, items: task.items, apiKey });
      const wrong = scoreBrief(task, r);
      const valid = r.replies.map((x) => x.stage === 'ok' || x.stage === 'facts');
      return { task: task.id, answered: true, success: !wrong.length, wrong, replies: r.replies.length, schemaValid: valid, passedFirst: r.replies[0].stage === 'ok', passed: r.ok,
        errors: r.replies.flatMap((x) => x.errors), ms: r.ms, firstMs: r.firstMs, usage: r.usage, cost: r.cost, waited, brief: r.brief };
    } catch (e) {
      if (e.code === 'KEY') throw e;
      if (['RATE', 'BUSY'].includes(e.code) && waited < waits.length) { await sleep(waits[waited++]); continue; }
      return { task: task.id, answered: false, success: false, wrong: [e.message], replies: 0, schemaValid: [], errors: [e.message], waited };
    }
  }
}

export function summarize(model, rows) {
  const answered = rows.filter((r) => r.answered), replies = answered.flatMap((r) => r.schemaValid);
  return {
    model: MODELS[model].label, id: MODELS[model].id, tasks: rows.length,
    success: rows.filter((r) => r.success).length,
    validJson: replies.filter(Boolean).length, replies: replies.length,
    passedFirst: answered.filter((r) => r.passedFirst).length, passed: answered.filter((r) => r.passed).length, answered: answered.length,
    ms: median(answered.map((r) => r.ms)), firstMs: median(answered.map((r) => r.firstMs)),
    cost: answered.length ? answered.reduce((t, r) => t + r.cost, 0) / answered.length : null,
    waits: rows.reduce((t, r) => t + r.waited, 0),
  };
}

export function table(totals) {
  return ['| Model | Success | Valid JSON | Passed on first reply | Latency (first words) | Cost per brief |', '|---|---|---|---|---|---|',
    ...totals.map((t) => `| ${t.model} | ${pct(t.success, t.tasks)} | ${pct(t.validJson, t.replies)} | ${pct(t.passedFirst, t.answered)} | ${sec(t.ms)} (${sec(t.firstMs)}) | ${usd(t.cost)} |`)].join('\n');
}

export function report(totals, results, tasks, { when, runs }) {
  const models = Object.keys(results);
  const cell = (rows) => rows.map((r) => (r.success ? '✓' : '✗') + (r.replies > 1 ? ' (retried)' : '')).join(' ');
  const misses = models.flatMap((m) => results[m].filter((r) => !r.success).map((r) => `- **${MODELS[m].label}, ${r.task}:** ${r.wrong.join('; ')}`));
  const waits = totals.filter((t) => t.waits).map((t) => `${t.model} was rate-limited or busy ${t.waits} time${t.waits === 1 ? '' : 's'}; the waiting is not part of its latency.`);
  return `# Results: ${totals.map((t) => t.model).join(' vs ')} on the baseline task set

Run on ${when}, ${tasks.length} tasks × ${runs} run${runs === 1 ? '' : 's'} per model, with the extension's own code (\`npm run bench\`).

${table(totals)}

- **Success:** the final brief passed every check and did what its task asked (below).
- **Valid JSON:** share of all replies, first tries and retries, that were JSON following the schema.
- **Passed on first reply:** no retry needed. This also covers the fact checks: real story ids, correct outage status, length limits.
- **Latency:** middle value (median) for a whole brief, including a retry if there was one. In brackets: until the first words appeared.
- **Cost per brief:** average, from the token counts each provider reported, at its standard paid price. On Gemini's free tier nothing is charged; this is what the same use would cost on the paid tier.
${waits.map((w) => `- ${w}\n`).join('')}
## Task by task

| Task | What it checks | ${models.map((m) => MODELS[m].label).join(' | ')} |
|---|---|${models.map(() => '---|').join('')}
${tasks.map((t) => `| ${t.id} | ${t.checks} | ${models.map((m) => cell(results[m].filter((r) => r.task === t.id))).join(' | ')} |`).join('\n')}

${misses.length ? `## What went wrong\n\n${misses.join('\n')}` : 'Every task succeeded on every model.'}

${tasks.length * runs} answers per model is a small sample: a difference of one or two tasks can be luck.
All models ran at their "low" thinking setting with the same prompt and schema. Full replies: [results.json](results.json).
`;
}

export async function askKey(name, label) {
  if (process.env[name]) return process.env[name].trim();
  if (!process.stdin.isTTY) return '';
  process.stdout.write(`${label} API key (hidden, Enter to skip): `);
  // readline echoes what is typed to its own output, so give it one that goes nowhere.
  const rl = createInterface({ input: process.stdin, output: new Writable({ write: (_c, _e, done) => done() }), terminal: true });
  const key = await rl.question('');
  rl.close(); process.stdout.write('\n');
  return key.trim();
}

async function main() {
  const { tasks } = JSON.parse(readFileSync(file('tasks.json'), 'utf8'));
  const at = process.argv.indexOf('--runs');
  const runs = at > 0 ? Math.min(10, Math.max(1, Number(process.argv[at + 1]) || 1)) : 1;
  const keys = { claude: await askKey('ANTHROPIC_API_KEY', 'Claude'), gemini: await askKey('GEMINI_API_KEY', 'Gemini') };
  const models = Object.keys(MODELS).filter((m) => keys[keyFor(m)]);
  if (models.length < 2) { console.error('A comparison needs two models: give a Gemini key (it covers two), or both keys. Nothing was run.'); process.exit(1); }

  // The models take turns, so a wrong key shows up on the first task, before much is spent.
  const results = Object.fromEntries(models.map((m) => [m, []]));
  for (let n = 0; n < runs; n++) for (const task of tasks) {
    console.log(`\n${task.id}${runs > 1 ? ` (run ${n + 1})` : ''}`);
    for (const model of models) {
      const r = await runTask(model, task, keys[keyFor(model)]);
      results[model].push(r);
      console.log(`  ${r.success ? '✓' : '✗'} ${MODELS[model].label.padEnd(17)} ${r.answered ? `${sec(r.ms).padStart(7)}  ${usd(r.cost)}${r.replies > 1 ? '  retried once' : ''}` : ''}${r.success ? '' : `  ${r.wrong[0]}`}`);
    }
  }
  const totals = Object.entries(results).map(([m, rows]) => summarize(m, rows));
  const when = new Date().toISOString().slice(0, 10);
  writeFileSync(file('results.json'), JSON.stringify({ when, runs, totals, results }, null, 1) + '\n');
  writeFileSync(file('RESULTS.md'), report(totals, results, tasks, { when, runs }));
  const readme = file('../README.md'), text = readFileSync(readme, 'utf8');
  const next = text.replace(/(<!-- bench:start -->)[^]*(<!-- bench:end -->)/, `$1\nRun on ${when}, ${tasks.length} tasks × ${runs} per model.\n\n${table(totals)}\n$2`);
  if (next !== text) writeFileSync(readme, next);
  console.log(`\n${table(totals)}\n\nSaved to bench/RESULTS.md, bench/results.json and the README.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(`\n${e.message}`); process.exit(1); });
