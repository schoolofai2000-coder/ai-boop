// The facts behind the agent's tools: the collected news, service status pages and GitHub.
// Used by the tools (when the agent asks) and by the watches (every few minutes in the background).
import { COMPANIES, SOURCES } from '../shared/config.js';
import { parseStatus } from '../background/sources.js';
import { degradedId, sortKey, titleTokens } from '../shared/util.js';

const TIMEOUT_MS = 15e3;
export const NEWS_DAYS = 7;          // how long AI Boop keeps news

/** An error whose message tells the model what went wrong and what to try next. */
export class ToolError extends Error {}

async function getJson(url, { fetch, signal, headers }) {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const res = await fetch(url, { headers, cache: 'no-cache', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  return { res, body: res.ok ? await res.json() : null };
}

export function duration(ms) {
  const min = Math.max(0, Math.round(ms / 60e3)), h = Math.floor(min / 60), d = Math.floor(h / 24);
  return d ? `${d} d ${h % 24} h` : h ? `${h} h ${min % 60} min` : `${min} min`;
}

// ---------- news ----------
export const NEWS_KINDS = {
  any: () => true,
  launches: (i) => i.category === 'launch',
  outages: (i) => i.category === 'outage',
  breaking_news: (i) => i.category === 'breaking',
  dev_tools: (i) => i.category === 'tools',
  papers: (i) => i.category === 'research',
  discussions: (i) => i.category === 'trending',
  github_repos: (i) => i.sourceId === 'github',
  models_and_demos: (i) => i.category === 'opensource' && i.sourceId !== 'github',
  expert_posts: (i) => i.category === 'curators',
};
// Every story here is about AI and recent, so these words don't narrow anything down.
const FILLER = new Set(['ai', 'news', 'latest', 'recent', 'today', 'week', 'story', 'stories', 'about', 'what', 'any', 'trending', 'artificial', 'intelligence']);

/** How many of the wanted words a story matches. "openai" also matches a headline that only says ChatGPT. */
export function newsMatch(item, query) {
  const wanted = [...titleTokens(query)].filter((w) => !FILLER.has(w));
  if (!wanted.length) return { wanted: 0, hits: 0 };
  const words = [...titleTokens(`${item.title} ${item.source} ${(item.alsoOn || []).join(' ')}`)];
  const hits = wanted.filter((w) => words.some((x) => x === w || (w.length > 3 && x.startsWith(w))) || COMPANIES[w]?.match.test(item.title)).length;
  return { wanted: wanted.length, hits };
}

export function searchNews(items, { query, kind, days, limit = 8 }, now) {
  return items
    .filter((i) => NEWS_KINDS[kind](i) && sortKey(i) >= now - days * 86400e3)
    .map((i) => ({ i, ...newsMatch(i, query) }))
    .filter((m) => !m.wanted || m.hits)
    .sort((a, b) => b.hits - a.hits || (kind === 'github_repos' ? (b.i.score || 0) - (a.i.score || 0) : sortKey(b.i) - sortKey(a.i)))
    .slice(0, limit).map((m) => m.i);
}

// ---------- service status ----------
export const SERVICES = {
  chatgpt: { label: 'ChatGPT / OpenAI', id: 'status-openai' },
  claude: { label: 'Claude', id: 'status-claude' },
  perplexity: { label: 'Perplexity', id: 'status-perplexity' },
  github: { label: 'GitHub', id: 'status-github' },
};

export async function readStatus(service, { fetch, signal, now }) {
  const { label, id } = SERVICES[service];
  const src = { ...SOURCES.find((s) => s.id === id), name: label, only: undefined };      // all of GitHub, not just Copilot
  const host = new URL(src.url).host;
  const retry = `This does not mean ${label} is down. Try once more, or tell the user the status page did not answer.`;
  let r;
  try { r = await getJson(src.url, { fetch, signal }); } catch (e) {
    if (signal?.aborted) throw e;
    throw new ToolError(`Could not reach ${host}. ${retry}`);
  }
  if (!r.body) throw new ToolError(`${host} answered with HTTP ${r.res.status}. ${retry}`);
  const problems = parseStatus(src, r.body, now).map((p) => {
    const dated = p.id !== degradedId(id);         // without an incident the page doesn't say when it began
    return { title: p.title.replace(`${label}: `, ''), impact: p.meta, since: dated ? new Date(p.ts).toISOString() : null, lasting: dated ? duration(now - p.ts) : null, link: p.url };
  });
  return { service: label, state: problems.length ? 'problem' : 'operational', problems, status_page: src.page };
}

// ---------- GitHub ----------
export function repoName(text) {
  const m = String(text).trim().match(/^(?:https?:\/\/)?(?:www\.)?(?:github\.com\/)?([\w-]+\/[\w.-]+?)(?:\.git)?\/?$/i);
  return m ? m[1] : null;
}

export async function readRepo(text, { fetch, signal, now }) {
  const repo = repoName(text);
  if (!repo) throw new ToolError(`"${String(text).slice(0, 80)}" is not a full repository name. Use owner/name, for example vllm-project/vllm. If you only know the name, find the owner with search_ai_news and kind github_repos.`);
  let r;
  try { r = await getJson(`https://api.github.com/repos/${repo}`, { fetch, signal, headers: { Accept: 'application/vnd.github+json' } }); } catch (e) {
    if (signal?.aborted) throw e;
    throw new ToolError('Could not reach GitHub. Try once more, or tell the user GitHub did not answer.');
  }
  if (r.res.status === 404) throw new ToolError(`GitHub has no public repository called ${repo}. Check the spelling, or find the right owner/name with search_ai_news and kind github_repos.`);
  if (r.res.status === 403 || r.res.status === 429) {
    const reset = Number(r.res.headers.get('x-ratelimit-reset')) * 1000;
    throw new ToolError(`GitHub allows about 60 lookups an hour and they are used up${reset > now ? `; it resets in ${duration(reset - now)}` : ''}. Don't call this tool again now. Tell the user when to try again.`);
  }
  if (!r.body) throw new ToolError(`GitHub answered with HTTP ${r.res.status}. Try once more, or tell the user GitHub did not answer.`);
  const b = r.body, days = Math.max(1, Math.round((now - Date.parse(b.created_at)) / 86400e3));
  return {
    repo: b.full_name, description: b.description, stars: b.stargazers_count, forks: b.forks_count, open_issues_and_pull_requests: b.open_issues_count,
    language: b.language, license: b.license?.spdx_id ?? null, created: b.created_at, age_days: days, average_stars_per_day: Math.round(b.stargazers_count / days),
    last_code_push: b.pushed_at, link: b.html_url,
  };
}
