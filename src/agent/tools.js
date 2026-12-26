// The agent's four tools. Each has a name, a described schema, and error messages that say what to do next.
import { validate } from '../ai/schema.js';
import { sortKey } from '../shared/util.js';
import { NEWS_DAYS, NEWS_KINDS, SERVICES, ToolError, newsMatch, readRepo, readStatus, repoName, searchNews } from './live-data.js';
import { MAX_WATCHES, describeWatch, sameWatch } from './watches.js';

const params = (properties, optional = []) => {
  const all = { reason: { type: 'string', description: 'One short sentence for the user: why you are calling this tool now' }, ...properties };
  return { type: 'object', properties: all, required: Object.keys(all).filter((k) => !optional.includes(k)), additionalProperties: false };
};

export const TOOLS = [
  {
    name: 'search_ai_news',
    description: `Searches the AI news AI Boop collected from 30 sources in the last ${NEWS_DAYS} days: launches, press, outages, papers, GitHub repositories and discussions. Use it for anything about recent AI events. Returns up to 8 stories with title, source, time and link; GitHub stories also give the repository as owner/name.`,
    parameters: params({
      query: { type: 'string', description: 'One to three keywords, such as "OpenAI" or "vllm". Use an empty string to get the top stories of the chosen kind.' },
      kind: { type: 'string', enum: Object.keys(NEWS_KINDS), description: 'Which kind of story. "github_repos" means new open-source repositories, most stars first.' },
      days: { type: 'integer', description: `How many days back to look, from 1 to ${NEWS_DAYS}` },
    }),
    async run({ query, kind, days }, env) {
      if (days < 1 || days > NEWS_DAYS) throw new ToolError(`days must be from 1 to ${NEWS_DAYS}, got ${days}. AI Boop only keeps ${NEWS_DAYS} days of news, so use ${days < 1 ? 1 : NEWS_DAYS}.`);
      const items = await env.items();
      if (!items.length) throw new ToolError('AI Boop has not collected any news yet. Tell the user to wait a minute and ask again.');
      const found = searchNews(items, { query, kind, days }, env.now);
      return {
        found: found.length,
        stories: found.map((i) => ({
          title: i.title, source: i.source, published: new Date(i.ts || sortKey(i)).toISOString(),
          ...(i.alsoOn?.length ? { also_reported_by: i.alsoOn.length } : {}), ...(i.meta ? { details: i.meta } : {}),
          ...(i.category === 'outage' ? { problem_is: i.status === 'active' ? 'ongoing' : 'resolved' } : {}),
          ...(i.sourceId === 'github' ? { repo: repoName(i.url) } : {}), link: i.url,
        })),
        ...(found.length ? {} : { hint: 'Nothing matched. Try one broader keyword, kind "any", or more days. If that also fails, say that no such news was found.' }),
      };
    },
  },
  {
    name: 'check_service_status',
    description: 'Reads the official status page of one AI service right now. Returns whether it is operational and, for each current problem, what is wrong, since when, and how long it has lasted. Checks one service per call.',
    parameters: params({ service: { type: 'string', enum: Object.keys(SERVICES), description: 'Which service to check. "chatgpt" covers all of OpenAI.' } }),
    run: ({ service }, env) => readStatus(service, env),
  },
  {
    name: 'get_github_repo_stats',
    description: 'Reads live numbers for one public GitHub repository: stars, forks, open issues, age, average stars per day and last code push. Use it whenever a number about a repository is needed, never your memory.',
    parameters: params({ repo: { type: 'string', description: 'The repository as owner/name, for example vllm-project/vllm' } }),
    run: ({ repo }, env) => readRepo(repo, env),
  },
  {
    name: 'create_watch',
    description: 'Keeps watching something after this chat ends and shows a Chrome notification when it happens. Only use it when the user asks to be told, alerted or notified. Three types: "service_problem" (a service breaks), "news" (a new story contains all the keywords), "github_stars" (a repository reaches a number of stars).',
    parameters: params({
      type: { type: 'string', enum: ['service_problem', 'news', 'github_stars'], description: 'What to watch for' },
      target: { type: 'string', description: `For service_problem: one of ${Object.keys(SERVICES).join(', ')}. For news: one to three keywords. For github_stars: the repository as owner/name.` },
      threshold: { type: 'integer', description: 'Only for github_stars: the number of stars to wait for' },
    }, ['threshold']),
    async run({ type, target, threshold }, env) {
      const w = { id: crypto.randomUUID(), type, target: target.trim(), createdAt: env.now };
      let current;
      if (type === 'service_problem') {
        w.target = w.target.toLowerCase();
        if (!Object.hasOwn(SERVICES, w.target)) throw new ToolError(`AI Boop cannot watch "${target}". For service_problem, target must be one of: ${Object.keys(SERVICES).join(', ')}.`);
        const s = await readStatus(w.target, env);
        Object.assign(w, { inProblem: s.state === 'problem', checkedAt: env.now });
        current = s.state === 'problem' ? `It has a problem right now (${s.problems[0].title}). The alert is for the next one, after this is fixed.` : 'It is operational right now.';
      } else if (type === 'news') {
        if (!newsMatch({ title: '', source: '' }, w.target).wanted) throw new ToolError(`"${target}" is too general: every story here is AI news. Use a company, product or project name as target.`);
        w.seenUntil = env.now;
      } else {
        if (!Number.isInteger(threshold)) throw new ToolError('github_stars needs a threshold: the number of stars to wait for, for example 50000. If the user gave none, ask them.');
        const r = await readRepo(w.target, env);
        if (r.stars >= threshold) throw new ToolError(`${r.repo} already has ${r.stars} stars, which is not below ${threshold}. Tell the user, or use a higher number.`);
        Object.assign(w, { target: r.repo, threshold, last: r.stars, checkedAt: env.now });
        current = `It has ${r.stars} stars now, ${threshold - r.stars} to go.`;
      }
      await env.updateWatches((list) => {
        if (list.some((x) => !x.done && sameWatch(x, w))) throw new ToolError('This exact watch is already running. Tell the user it is already set up.');
        if (list.filter((x) => !x.done).length >= MAX_WATCHES) throw new ToolError(`There are already ${MAX_WATCHES} watches, the most allowed. Tell the user to remove one from the Watches list first.`);
        return [...list, w];
      });
      return { saved: true, watch: describeWatch(w), ...(current ? { current } : {}), note: 'AI Boop checks while Chrome is open. The user can remove it in the Watches list.' };
    },
  },
];

/** The tools in the format Gemini expects. */
export const declarations = () => TOOLS.map(({ name, description, parameters }) => ({ type: 'function', name, description, parameters }));

/** Runs one tool call. Never throws for a failed tool: the model gets the error and can correct itself. */
export async function runTool(name, args, env) {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return { ok: false, result: { error: `There is no tool called ${name}. Use one of: ${TOOLS.map((t) => t.name).join(', ')}.` } };
  const wrong = validate(tool.parameters, args ?? {}, 'reply').filter((e) => !/^reason /.test(e));     // a missing reason is no reason to fail
  if (wrong.length) return { ok: false, result: { error: `Wrong arguments for ${name}: ${wrong.join('; ')}. Fix them and call the tool again.` } };
  try { return { ok: true, result: await tool.run(args, env) }; } catch (e) {
    if (env.signal?.aborted) throw e;
    if (!(e instanceof ToolError)) console.error('[AI Boop] tool failed', name, e);
    return { ok: false, result: { error: e instanceof ToolError ? e.message : `${name} failed unexpectedly (${e.message}). Don't repeat the same call; tell the user it did not work.` } };
  }
}
