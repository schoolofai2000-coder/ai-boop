// Stands in for Anthropic's and Google's servers: same events, scripted answers, no network and no keys.
const enc = new TextEncoder();

function claudeEvents({ text, stop = 'end_turn', usage = { input: 3000, output: 500 }, error }) {
  const mid = 12, e = [];
  e.push({ type: 'message_start', message: { usage: { input_tokens: usage.input, output_tokens: 1 } } }, { type: 'ping' });
  e.push({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'x' } }, { type: 'content_block_stop', index: 0 });
  for (let i = 0; i < text.length; i += mid) e.push({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: text.slice(i, i + mid) } });
  if (error) return [...e, { type: 'error', error }];
  return [...e, { type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: usage.output } }, { type: 'message_stop' }];
}
function geminiEvents({ text, stop = 'completed', usage = { input: 3000, output: 400, thought: 100 }, error }) {
  const mid = 12, e = [{ event_type: 'interaction.created', interaction: { status: 'in_progress' } }];
  e.push({ event_type: 'step.start', index: 0, step: { type: 'thought' } }, { event_type: 'step.delta', index: 0, delta: { type: 'thought_signature', signature: 'x' } }, { event_type: 'step.stop', index: 0 });
  for (let i = 0; i < text.length; i += mid) e.push({ event_type: 'step.delta', index: 1, delta: { type: 'text', text: text.slice(i, i + mid) } });
  if (error) return [...e, { event_type: 'error', error }];
  return [...e, { event_type: 'interaction.completed', interaction: { status: stop, usage: { total_input_tokens: usage.input, total_output_tokens: usage.output, total_thought_tokens: usage.thought } } }];
}

/** answers: one per expected request: { text } | { http, body } | { text, drop: true } … `chunk` = bytes per network chunk. */
export function fakeAI(answers, { chunk = 11, newline = '\n' } = {}) {
  const requests = [];
  const fetch = async (url, opts) => {
    const gemini = String(url).includes('googleapis'), a = answers[requests.length];
    requests.push({ url: String(url), headers: opts.headers, body: JSON.parse(opts.body), signal: opts.signal });
    if (!a) throw new Error('unexpected extra request');
    if (a.offline) throw new TypeError('fetch failed');
    if (a.http) return new Response(JSON.stringify(a.body || {}), { status: a.http });
    let events = (gemini ? geminiEvents : claudeEvents)(a);
    if (a.drop) events = events.slice(0, -2);
    const bytes = enc.encode(events.map((e) => `event: ${e.type || e.event_type}${newline}data: ${JSON.stringify(e)}${newline}${newline}`).join('') + (gemini && !a.drop ? `event: done${newline}data: [DONE]${newline}${newline}` : ''));
    let i = 0;
    return new Response(new ReadableStream({
      async pull(c) {
        opts.signal?.throwIfAborted();
        if (a.hang && i > bytes.length / 2) await new Promise((_, no) => opts.signal.addEventListener('abort', () => no(opts.signal.reason)));
        if (i >= bytes.length) return c.close();
        c.enqueue(bytes.slice(i, i += chunk));
      },
    }), { status: 200 });
  };
  return { fetch, requests };
}
