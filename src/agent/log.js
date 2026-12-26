// Turns finished answers into a readable log: every query, reply, tool call and result, in order. Never contains the API key.
import { MODELS } from '../ai/models.js';

const NAMES = { user_input: 'question', thought: 'thought', function_call: 'tool call', function_result: 'tool result', model_output: 'LLM text' };
const fence = (text, lang = '') => { const f = '`'.repeat(Math.max(3, ...(String(text).match(/`+/g) || []).map((m) => m.length + 1))); return `${f}${lang}\n${text}\n${f}`; };
const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;

/** The tools a run used, in order: "search_ai_news → get_github_repo_stats". */
export const toolPath = (run) => run.queries.map((q) => q.calls.map((c) => c.name).join(' + ')).filter(Boolean).join(' → ') || 'none';

export function runToMarkdown(run) {
  const out = [`## Question: ${run.question.replace(/\s+/g, ' ')}`, `**Tools used:** ${toolPath(run)}`];
  for (const q of run.queries) {
    out.push(`### Query ${q.n}`);
    out.push(`**Sent to the LLM:** the instructions, the four tools and the whole history so far, ${q.carried.length} step${q.carried.length === 1 ? '' : 's'} (${q.carried.map((t) => NAMES[t] || t).join(', ')}).`);
    const answered = q === run.queries.at(-1);
    out.push(`**LLM response** (${secs(q.ms)}, ${q.usage.input} tokens in, ${q.usage.output} out):`);
    for (const t of q.thoughts) out.push(`Thought: ${t.trim()}`);
    if (q.text.trim() && !answered) out.push(q.text.trim());
    for (const c of q.calls) {
      if (c.reason) out.push(`Reason: ${c.reason}`);
      out.push(`**Tool call:** \`${c.name}\``, fence(JSON.stringify(c.args, null, 2), 'json'));
    }
    for (const c of q.calls) out.push(`**Tool result** from \`${c.name}\` (${c.ok ? 'worked' : 'error'}, ${secs(c.ms)}):`, fence(JSON.stringify(c.result, null, 2), 'json'));
    if (answered) out.push(`**Final result:**`, run.answer.split('\n').map((l) => `> ${l}`).join('\n'));
  }
  out.push(`_${run.queries.length} ${run.queries.length === 1 ? 'query' : 'queries'} to the LLM, ${secs(run.ms)} in total, ${run.usage.input + run.usage.output} tokens, $${run.cost.toFixed(5)} at Gemini's paid price (free on the free tier)._`);
  return out.join('\n\n');
}

export function toMarkdown(runs, { when = new Date(), note = '' } = {}) {
  const models = [...new Set(runs.map((r) => MODELS[r.model].label))].join(', ');
  return [`# Ask Boop: agent log`, `Recorded ${when.toISOString().slice(0, 16).replace('T', ' ')} UTC with ${models}.${note ? ` ${note}` : ''}`, ...runs.map(runToMarkdown)].join('\n\n') + '\n';
}
