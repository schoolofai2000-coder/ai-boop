// Turns one day of AI Boop items into a short written brief.
// Engine order: Chrome's built-in on-device model (free, private) → Claude or Gemini (user's own key) → none.
import { CATEGORIES, CATEGORY_ORDER } from '../shared/config.js';
import { MODELS, keyFor } from '../ai/models.js';
import { writeBrief } from '../ai/write-brief.js';

// 0 = most important. Derived from config so new categories can't break sorting.
const PRIORITY = Object.fromEntries(CATEGORY_ORDER.map((c, i) => [c, i]));
const prio = (c) => PRIORITY[c] ?? CATEGORY_ORDER.length;

export function digestText(items, max = 70) {
  return [...items]
    .sort((a, b) => prio(a.category) - prio(b.category) || (b.score || 0) - (a.score || 0))
    .slice(0, max)
    .map((i) => `- [${CATEGORIES[i.category]?.label}] ${i.title} (${i.source}${i.meta ? ', ' + i.meta : ''}${i.status ? ', ' + i.status : ''})`)
    .join('\n');
}

/**
 * Always-available fallback: a structured brief built from the data itself (ranking, not generation).
 * Used when no AI engine is available so the button never dead-ends.
 */
export function quickSummary(items) {
  const rank = (i) => (prio(i.category) * -1000) + Math.min(i.score || 0, 999) + (i.alsoOn?.length || 0) * 150;
  const sorted = [...items].sort((a, b) => rank(b) - rank(a));
  const launches = sorted.filter((i) => i.category === 'launch').slice(0, 3);
  const news = sorted.filter((i) => i.category === 'breaking')
    .sort((a, b) => (b.alsoOn?.length || 0) - (a.alsoOn?.length || 0) || b.ts - a.ts).slice(0, 5 - launches.length);
  const top = [...launches, ...news];
  const outages = items.filter((i) => i.category === 'outage');
  const byScore = (a, b) => (b.score || 0) - (a.score || 0) || (b.ts || 0) - (a.ts || 0);
  const pick = (cat, n) => items.filter((i) => i.category === cat).sort(byScore).slice(0, n);
  const builders = [...pick('tools', 2), ...pick('research', 1), ...pick('opensource', 1)];
  const look = [...pick('trending', 2), ...pick('curators', 1)];
  const line = (i) => `- **${i.source}**: ${i.title}${i.alsoOn?.length ? ` (covered by ${i.alsoOn.length + 1} sources)` : ''}`;
  const lead = top[0] ? `The biggest story: **${top[0].title}** (${top[0].source}).` : 'A quiet stretch in AI.';
  return [
    lead,
    '## Top stories', ...(top.length ? top.map(line) : ['- Nothing major yet.']),
    '## Outages', ...(outages.length ? outages.map((i) => `- **${i.title.split(':')[0]}**: ${i.status === 'resolved' ? 'resolved ✓' : 'ongoing'}, ${i.title.split(':').slice(1).join(':').trim()}`) : ['- No major outages.']),
    '## For builders', ...(builders.length ? builders.map(line) : ['- No new releases or papers.']),
    '## Worth a look', ...(look.length ? look.map(line) : ['- Nothing trending right now.']),
  ].join('\n');
}

/** Options for Chrome's built-in Summarizer. Chrome asks callers to state the languages explicitly. */
export const SUMMARIZER_OPTIONS = {
  type: 'key-points', format: 'markdown', length: 'long',
  expectedInputLanguages: ['en'], expectedContextLanguages: ['en'], outputLanguage: 'en',
};

/**
 * On-device AI resolves to { engine, text } (markdown). Claude and Gemini stream, are checked against the schema,
 * and resolve to { engine, result } (see writeBrief).
 */
export async function summarizeDay(items, settings, onProgress = () => {}, { keys = {}, signal, on, damageFirst } = {}) {
  const provider = settings.aiProvider || 'auto';
  if (provider === 'off') throw Object.assign(new Error('AI summary is turned off in Settings'), { code: 'OFF' });
  const digest = digestText(items);

  if ((provider === 'auto' || provider === 'ondevice') && 'Summarizer' in self) {
    let summarizer;
    try {
      const availability = await self.Summarizer.availability(SUMMARIZER_OPTIONS);
      if (availability !== 'unavailable') {
        if (availability !== 'available') onProgress('Preparing Chrome\'s on-device AI (one-time download)…');
        summarizer = await self.Summarizer.create({
          ...SUMMARIZER_OPTIONS,
          sharedContext: 'A day of AI-industry news headlines: model launches, outages, breaking news, developer and infrastructure releases, research papers, trending discussions, open-source projects and curated posts.',
          monitor(m) { m.addEventListener('downloadprogress', (e) => onProgress(`Downloading on-device AI… ${Math.round(e.loaded * 100)}%`)); },
        });
        onProgress('Summarizing on your device…');
        let input = digest;
        // Stay inside the model's input budget.
        while (summarizer.inputQuota && (await summarizer.measureInputUsage(input)) > summarizer.inputQuota * 0.9) {
          input = input.split('\n').slice(0, -10).join('\n');
        }
        const text = await summarizer.summarize(input, { context: 'Most important launches first, then outages, then notable discussions. Only use facts from the headlines.' });
        return { engine: 'Chrome on-device AI (Gemini Nano) — nothing left your computer', text };
      }
    } catch (e) {
      if (provider === 'ondevice') throw e;
      // Expected on machines where the model isn't ready yet: fall back quietly (info, not a warning in chrome://extensions).
      console.info(`[AI Boop] on-device AI not usable right now (${e?.name || 'Error'}: ${e?.message || e}); falling back`);
    } finally {
      summarizer?.destroy?.();      // frees the model's memory, also after an error
    }
  }

  const model = provider in MODELS ? provider : provider === 'auto' ? Object.keys(MODELS).find((k) => keys[keyFor(k)]) : null;
  if (model && keys[keyFor(model)]) {
    const { label } = MODELS[model];
    onProgress(`Asking ${label}…`);
    const result = await writeBrief({ model, items, apiKey: keys[keyFor(model)], signal, on, damageFirst });
    if (!result.ok) {
      const last = result.replies.at(-1);
      throw Object.assign(new Error(last.stage === 'refused' ? `${label} declined to summarize these headlines.`
        : `${label} sent two replies that failed the check (${last.errors[0]}).`), { code: 'INVALID', result });
    }
    return { engine: label, result };
  }
  throw Object.assign(new Error('No AI engine available'), { code: 'NO_ENGINE', needsKey: provider in MODELS ? provider : null });
}
