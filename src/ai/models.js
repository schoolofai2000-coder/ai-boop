// The two AI models AI Boop can write with, behind one streaming interface.
// Plain fetch on purpose: the extension has no dependencies and no build step.

const MAX_OUTPUT = 8000;            // includes the model's own thinking, so far more than the brief itself needs
const TIMEOUT_MS = 120e3;

/** Prices are US dollars per million tokens, from each provider's pricing page (checked 17 December 2026).
 *  Claude's price is for prompts up to 100,000 tokens; a brief uses a few thousand. */
export const MODELS = {
  claude: {
    id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', maker: 'Anthropic',
    prices: [{ input: 0.10, output: 0.50 }],
    request: ({ system, prompt, schema, apiKey }) => ({
      url: 'https://api.anthropic.com/v1/messages',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: {
        model: 'claude-haiku-5-5', max_tokens: MAX_OUTPUT, stream: true, system,
        messages: [{ role: 'user', content: prompt }],
        output_config: { effort: 'low', format: { type: 'json_schema', schema } },
      },
    }),
    read: readClaude,
  },
  gemini: {
    id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', maker: 'Google',
    prices: [{ input: 0.75, output: 3.75 }, { from: '2027-01-01', input: 1.50, output: 7.50 }],
    request: (args) => geminiRequest('gemini-3.8-flash', args),
    read: readGemini,
  },
  // A second, cheaper Gemini model that the same free Gemini key can use. Used by the benchmark.
  'gemini-lite': {
    id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', maker: 'Google', key: 'gemini',
    prices: [{ input: 0.30, output: 2.50 }],
    request: (args) => geminiRequest('gemini-3.5-flash-lite', args),
    read: readGemini,
  },
};

function geminiRequest(model, { system, prompt, schema, apiKey }) {
  return {
    url: 'https://generativelanguage.googleapis.com/v1beta/interactions?alt=sse',
    headers: { 'x-goog-api-key': apiKey, 'api-revision': '2026-05-20' },
    body: {
      model, stream: true, store: false, system_instruction: system, input: prompt,
      response_format: { type: 'text', mime_type: 'application/json', schema },
      generation_config: { thinking_level: 'low', max_output_tokens: MAX_OUTPUT },
    },
  };
}

/** Which saved key a model uses: its own, or (for Flash-Lite) the Gemini one. */
export const keyFor = (model) => MODELS[model].key || model;

export function costOf(model, usage, at = new Date()) {
  const day = at.toISOString().slice(0, 10);
  const price = MODELS[model].prices.filter((p) => !p.from || p.from <= day).at(-1);
  return (usage.input * price.input + usage.output * price.output) / 1e6;
}

// ---- What each provider's events mean. `s` collects: text, usage {input, output}, end.
// end: 'done' | 'cut' (ran out of room) | 'refused'

function readClaude(e, s) {
  if (e.type === 'message_start') {
    const u = e.message?.usage || {};
    s.usage.input = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
    s.usage.output = u.output_tokens || 0;
  } else if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') s.text += e.delta.text;
  else if (e.type === 'message_delta') {
    s.usage.output = e.usage?.output_tokens ?? s.usage.output;       // a running total that includes thinking
    s.stop = e.delta?.stop_reason ?? s.stop;
  } else if (e.type === 'message_stop') s.end = s.stop === 'refusal' ? 'refused' : s.stop === 'end_turn' ? 'done' : 'cut';
  else if (e.type === 'error') throw apiError('claude', 0, e.error);
}

function readGemini(e, s) {
  if (e.event_type === 'step.delta' && e.delta?.type === 'text') s.text += e.delta.text;
  else if (e.event_type === 'interaction.completed') {
    const { status, usage: u = {}, errors } = e.interaction || {};
    // Google reports thinking separately but bills it as output.
    s.usage = { input: u.total_input_tokens || 0, output: (u.total_output_tokens || 0) + (u.total_thought_tokens || 0) };
    if (status === 'failed' || status === 'cancelled') throw apiError('gemini', 0, errors?.[0]);
    s.end = status === 'completed' ? (s.text ? 'done' : 'refused') : 'cut';
  } else if (e.event_type === 'error') throw apiError('gemini', 0, e.error);
}

function apiError(model, status, error) {
  const { label, maker } = MODELS[model];
  const said = String(error?.message || '');
  const about = `${error?.code ?? ''} ${error?.type ?? ''} ${error?.status ?? ''}`.toLowerCase();
  const badKey = status === 401 || status === 403 || /authentication|permission|unauthenticated/.test(about) || /api key not valid|invalid x-api-key/i.test(said);
  const code = badKey ? 'KEY' : status === 429 || /rate_limit|resource_exhausted|too_many/.test(about) ? 'RATE'
    : status >= 500 || /overloaded|unavailable|internal|timeout/.test(about) ? 'BUSY' : 'API';
  const message = {
    KEY: `${maker} rejected this API key. Check it in Settings.${said ? ` ${maker} says: ${said.slice(0, 200)}` : ''}`,
    RATE: `${maker} is limiting this key right now. Try again in a minute.${said ? ` ${maker} says: ${said.slice(0, 200)}` : ''}`,
    BUSY: `${label} is busy or down right now. Try again in a minute.${said ? ` ${maker} says: ${said.slice(0, 200)}` : ''}`,
    API: `${label} returned an error: ${said || `HTTP ${status}`}`,
  }[code];
  return Object.assign(new Error(message), { code, status });
}

/** Splits a server-sent event stream into parsed events. Network chunks can end anywhere, even inside a character. */
export async function* sseEvents(body) {
  const decoder = new TextDecoder();
  let buffer = '';
  const parse = (block) => {
    const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n');
    return !data || data === '[DONE]' ? null : JSON.parse(data);
  };
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      // Keep a trailing \r: its \n may be in the next chunk.
      const held = !done && buffer.endsWith('\r') ? '\r' : '';
      buffer = buffer.slice(0, buffer.length - held.length).replace(/\r\n?/g, '\n');
      const blocks = buffer.split('\n\n');
      buffer = (done ? '' : blocks.pop()) + held;
      for (const b of blocks) { const e = parse(b); if (e) yield e; }
      if (done) return;
    }
  } finally { reader.cancel().catch(() => {}); }
}

/**
 * Sends one request and streams the answer.
 * onText(textSoFar) runs as words arrive. Resolves to { text, end, usage, ms, firstMs }.
 * Throws for anything that isn't an answer: a bad key, a rate limit, a dropped connection.
 */
export async function streamReply(model, { system, prompt, schema, apiKey, signal, onText = () => {} }) {
  const m = MODELS[model];
  const { url, headers, body } = m.request({ system, prompt, schema, apiKey });
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const began = performance.now(), s = { text: '', usage: { input: 0, output: 0 }, end: null };
  let firstMs = null;
  try {
    const res = await fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw apiError(model, res.status, (Array.isArray(data) ? data[0] : data)?.error);
    }
    for await (const event of sseEvents(res.body)) {
      const before = s.text.length;
      m.read(event, s);
      if (s.text.length > before) { firstMs ??= performance.now() - began; onText(s.text); }
    }
  } catch (e) {
    if (e.code && typeof e.code === 'string') throw e;
    if (signal?.aborted) throw Object.assign(new Error('Stopped'), { code: 'STOPPED' });
    if (timeout.aborted) throw Object.assign(new Error(`${m.label} took too long to answer.`), { code: 'BUSY' });
    throw Object.assign(new Error(`The connection to ${m.label} was lost. Check your internet and try again.`), { code: 'NETWORK', cause: e });
  }
  if (!s.end) throw Object.assign(new Error(`The connection to ${m.label} dropped before the answer was complete.`), { code: 'NETWORK' });
  return { text: s.text, end: s.end, usage: s.usage, ms: performance.now() - began, firstMs };
}

/**
 * One turn of a Gemini conversation with tools, not streamed. `input` is the whole history as a list of steps.
 * Returns { steps, status, usage, ms }: `steps` is what the model added (thoughts, tool calls, text).
 */
export async function askGemini(model, { system, input, tools, toolChoice = 'auto', apiKey, signal }) {
  const m = MODELS[model], timeout = AbortSignal.timeout(TIMEOUT_MS), began = performance.now();
  let data;
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey, 'api-revision': '2026-05-20' },
      body: JSON.stringify({
        model: m.id, store: false, system_instruction: system, input, tools,
        generation_config: { thinking_level: 'low', thinking_summaries: 'auto', tool_choice: toolChoice, max_output_tokens: MAX_OUTPUT },
      }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    data = await res.json().catch(() => ({}));
    if (!res.ok) throw apiError(model, res.status, (Array.isArray(data) ? data[0] : data)?.error);
  } catch (e) {
    if (e.code && typeof e.code === 'string') throw e;
    if (signal?.aborted) throw Object.assign(new Error('Stopped'), { code: 'STOPPED' });
    if (timeout.aborted) throw Object.assign(new Error(`${m.label} took too long to answer.`), { code: 'BUSY' });
    throw Object.assign(new Error(`The connection to ${m.label} was lost. Check your internet and try again.`), { code: 'NETWORK', cause: e });
  }
  const { status, steps = [], usage: u = {}, errors } = data;
  if (status === 'failed' || status === 'cancelled') throw apiError(model, 0, errors?.[0]);
  return {
    steps, status, ms: performance.now() - began,
    usage: { input: u.total_input_tokens || 0, output: (u.total_output_tokens || 0) + (u.total_thought_tokens || 0) },
  };
}
