// Runs all real-Chrome checks side by side, each in its own Chrome with its own throwaway profile. Run: npm run e2e
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const jobs = [['ui-check.mjs', 'card'], ['ui-check.mjs', 'pages'], ['agent-check.mjs']];
const results = await Promise.all(jobs.map(([script, ...args]) => new Promise((resolve) => {
  const p = spawn(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (out += d));
  p.on('close', (code) => { console.log(`\n== ${script.replace('.mjs', '')} ${args.join(' ')}\n${out.trim()}`); resolve({ code, passed: Number(out.match(/(\d+) passed/)?.[1] || 0) }); });
})));
console.log(`\nAll together: ${results.reduce((n, r) => n + r.passed, 0)} passed, ${results.some((r) => r.code) ? 'some FAILED' : 'none failed'}`);
process.exit(results.some((r) => r.code) ? 1 : 0);
