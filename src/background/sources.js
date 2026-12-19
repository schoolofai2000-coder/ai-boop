// Source adapters: each turns one HTTP response into normalized feed items.
// Item shape: { id, sourceId, source, category, title, url, ts, meta?, hot?, discussUrl?, status? }
import { parseFeed } from './rss.js';
import { AI_PATTERN, LIMITS, OFFICIAL_PUBLISHERS, TRUSTED_OUTLETS, UNCONFIRMED_PATTERN } from '../shared/config.js';
import { compactNumber, hashId, canonicalUrl } from '../shared/util.js';

/** Build the request URL for a source (some need a time window baked in). */
export function requestUrl(src, now = Date.now()) {
  if (src.type === 'hn') {
    const since = Math.floor((now - src.maxAgeHours * 3600e3) / 1000);
    return `${src.url}?tags=story&hitsPerPage=200&numericFilters=${encodeURIComponent(`created_at_i>${since},points>=60`)}`;
  }
  if (src.type === 'github') {
    const since = new Date(now - LIMITS.trendingMaxAgeDays * 86400e3).toISOString().slice(0, 10);
    const q = `topic:llm created:>${since}`;
    return `${src.url}?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=6`;
  }
  return src.url;
}

const base = (src, key, fields) => ({
  id: `${src.id}:${hashId(key)}`,
  sourceId: src.id,
  source: src.name,
  category: src.category,
  trust: src.trust,
  ...fields,
});

/**
 * Verification labels, applied to every parsed item:
 *  - trust 'unverified' (Google News outlet not on the trusted list) → may only corroborate, never originate.
 *  - unconfirmed=true (rumor / leak / "sources say" / question headline from a non-primary source) → hidden by default.
 */
export function classify(item) {
  const exempt = item.trust === 'official' || item.trust === 'research' || item.trust === 'curator';
  if (!exempt && UNCONFIRMED_PATTERN.test(item.title)) item.unconfirmed = true;
  else delete item.unconfirmed;
  return item;
}

/** Give items stored by an older version (no trust label yet) the same labels new items get. */
export function labelLegacy(item, sources) {
  if (item.trust) return item;
  const src = sources.find((s) => s.id === item.sourceId);
  let trust = src?.trust || 'community';
  if (trust === 'per-publisher') trust = OFFICIAL_PUBLISHERS.test(item.source) ? 'official' : TRUSTED_OUTLETS.test(item.source) ? 'press' : 'unverified';
  return classify({ ...item, trust });
}

const recentlyCreated = (iso, now) => {
  const t = Date.parse(iso);
  return t > 0 && now - t <= LIMITS.trendingMaxAgeDays * 86400e3;
};

export function parseRss(src, text, now) {
  const minTs = now - (src.maxAgeHours || 48) * 3600e3;
  let entries = parseFeed(text).filter((e) => e.ts >= minTs && e.ts <= now + 3600e3);
  // arXiv lists new papers, cross-lists and replacements; keep only brand-new submissions.
  if (src.arxivNewOnly) entries = entries.filter((e) => /Announce Type:\s*new\b/i.test(e.summary));
  if (src.aiOnly) entries = entries.filter((e) => AI_PATTERN.test(e.title + ' ' + e.summary));
  entries.sort((a, b) => b.ts - a.ts);
  if (src.limit) entries = entries.slice(0, src.limit);
  return entries.map((e) => {
    let title = src.titlePrefix && !e.title.toLowerCase().startsWith(src.titlePrefix.trim().toLowerCase()) ? src.titlePrefix + e.title : e.title;
    let source = src.name;
    if (src.splitPublisher) {
      // Google News titles look like "Headline - Publisher".
      const m = title.match(/^(.*)\s[-–—]\s([^-–—]{2,40})$/);
      if (m) { title = m[1].trim(); source = m[2].trim(); }
    }
    const official = src.splitPublisher && OFFICIAL_PUBLISHERS.test(source);
    const trust = !src.splitPublisher ? src.trust
      : official ? 'official'
      : TRUSTED_OUTLETS.test(source) ? 'press'
      : 'unverified';
    return {
      ...base(src, canonicalUrl(e.url) || title, { title, url: e.url, ts: Math.min(e.ts, now) }),   // e.summary is only for filtering: never stored
      source,
      trust,
      category: official ? 'launch' : src.category,
      via: src.splitPublisher ? src.name : undefined,
    };
  });
}

export function parseHn(src, json) {
  return (json.hits || [])
    .filter((h) => h.title && AI_PATTERN.test(h.title))
    .sort((a, b) => b.points - a.points)
    .slice(0, 15)
    .map((h) => base(src, h.objectID, {
      title: h.title,
      url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
      discussUrl: `https://news.ycombinator.com/item?id=${h.objectID}`,
      ts: h.created_at_i * 1000,
      meta: `${compactNumber(h.points)} pts · ${compactNumber(h.num_comments || 0)} comments`,
      score: h.points,
      hot: h.points >= LIMITS.hotPoints,
    }));
}

/** "unsloth/Qwen4-35B-A3B-GGUF" and "Qwen/Qwen4-35B-A3B" are the same model family. */
export function modelFamily(id = '') {
  let name = id.split('/').pop().toLowerCase();
  const SUFFIX = /[-_.](gguf|awq|gptq|mlx|onnx|exl2|fp8|fp16|bf16|int4|int8|nf4|\d+bit|q\d(_k(_[sml])?)?|uncensored|abliterated|heretic|distill(ed)?|quantized|quant|instruct|chat|it|hf|base|dev|preview|[a-z]{2,}-rco|gsq)$/;
  for (let prev = ''; prev !== name;) { prev = name; name = name.replace(SUFFIX, ''); }
  return name;
}

export function parseHfModels(src, json, now) {
  // "Trending" must also mean new: skip old models that are trending again.
  const fresh = (Array.isArray(json) ? json : []).filter((m) => recentlyCreated(m.createdAt, now));
  // One row per model family: re-uploads and quantized copies count toward the original.
  const families = new Map();
  for (const m of fresh) {
    const key = modelFamily(m.id);
    if (families.has(key)) families.get(key).variants++;
    else families.set(key, { ...m, variants: 0 });
  }
  return [...families.values()].slice(0, 6).map((m, i) => base(src, m.id, {
    title: `${m.id} is trending on Hugging Face`,
    url: `https://huggingface.co/${m.id}`,
    ts: Date.parse(m.createdAt),
    rankTs: now,                         // "trending now" — sort by when we saw it, not when it was created
    meta: `#${i + 1} trending · ${compactNumber(m.likes || 0)} likes · ${compactNumber(m.downloads || 0)} downloads${m.variants ? ` · +${m.variants} variant${m.variants > 1 ? 's' : ''}` : ''}`,
    score: m.trendingScore,
    hot: i === 0,
  }));
}

export function parseHfPapers(src, json, now) {
  const minTs = now - (src.maxAgeHours || 72) * 3600e3;
  return (Array.isArray(json) ? json : [])
    .map((d) => ({ d, ts: Date.parse(d.publishedAt) || Date.parse(d.paper?.publishedAt) || 0 }))
    .filter(({ d, ts }) => d.paper?.id && ts >= minTs)
    .sort((a, b) => (b.d.paper.upvotes || 0) - (a.d.paper.upvotes || 0))
    .slice(0, 6)
    .map(({ d, ts }, i) => base(src, d.paper.id, {
      title: d.title || d.paper.title,
      url: `https://huggingface.co/papers/${d.paper.id}`,
      ts,
      meta: `▲ ${compactNumber(d.paper.upvotes || 0)} upvotes${d.numComments ? ` · ${d.numComments} comments` : ''}`,
      score: d.paper.upvotes || 0,
      hot: i === 0 && (d.paper.upvotes || 0) >= 30,
    }));
}

export function parseHfSpaces(src, json, now) {
  const fresh = (Array.isArray(json) ? json : []).filter((sp) => recentlyCreated(sp.createdAt, now));
  return fresh.slice(0, 5).map((sp, i) => base(src, sp.id, {
    title: `${sp.id} — trending Space on Hugging Face`,
    url: `https://huggingface.co/spaces/${sp.id}`,
    ts: Date.parse(sp.createdAt),
    rankTs: now,
    meta: `#${i + 1} trending Space · ${compactNumber(sp.likes || 0)} likes${sp.sdk ? ' · ' + sp.sdk : ''}`,
    score: sp.trendingScore,
  }));
}

export function parseGithub(src, json, now) {
  return (json.items || []).slice(0, 6).map((r) => base(src, r.full_name, {
    title: `${r.full_name}${r.description ? ' — ' + r.description.slice(0, 90) : ''}`,
    url: r.html_url,
    ts: Date.parse(r.created_at) || now,
    rankTs: now,
    meta: `${compactNumber(r.stargazers_count)} ★ · ${r.language || 'repo'}`,
    score: r.stargazers_count,
  }));
}

const IMPACT_LABEL = { none: 'Notice', minor: 'Degraded performance', major: 'Partial outage', critical: 'Major outage' };

/**
 * Atlassian-Statuspage-compatible summary.json (also served by incident.io pages).
 * Returns only *active* problems; the store marks earlier problems resolved when they disappear.
 */
export function parseStatus(src, json, now) {
  const only = src.only ? new RegExp(src.only, 'i') : null;
  const items = [];
  const incidents = (json.incidents || []).filter((i) =>
    i.status !== 'resolved' && i.status !== 'postmortem' &&
    // "Notice"-level incidents (impact none) are informational: only show them while fresh.
    (i.impact !== 'none' || now - (Date.parse(i.created_at) || now) < 24 * 3600e3));
  for (const inc of incidents) {
    if (only && !only.test(inc.name + ' ' + (inc.components || []).map((c) => c.name).join(' '))) continue;
    items.push(base(src, inc.id, {
      title: `${src.name}: ${inc.name}`,
      url: inc.shortlink || src.page,
      ts: Date.parse(inc.created_at) || now,
      meta: `${IMPACT_LABEL[inc.impact] || 'Incident'} · ${inc.status}`,
      status: 'active',
      hot: inc.impact === 'major' || inc.impact === 'critical',
    }));
  }
  if (!items.length) {
    // No incident objects (e.g. incident.io pages) — fall back to degraded components.
    const bad = (json.components || []).filter((c) => c.status && c.status !== 'operational' && !c.group && (!only || only.test(c.name)));
    const indicator = json.status?.indicator;
    if (bad.length || (!only && indicator && indicator !== 'none')) {
      // One stable id per source: the same ongoing problem keeps its id even if it spreads to
      // more components or runs past midnight. (Resolved items are re-keyed in store.js.)
      items.push(base(src, 'degraded', {
        title: `${src.name}: ${json.status?.description && indicator !== 'none' ? json.status.description : 'Some services degraded'}`,
        url: src.page,
        ts: now,
        meta: bad.length ? `Affected: ${bad.slice(0, 3).map((c) => c.name).join(', ')}${bad.length > 3 ? ` +${bad.length - 3}` : ''}` : (IMPACT_LABEL[indicator] || 'Incident'),
        status: 'active',
        hot: indicator === 'major' || indicator === 'critical',
      }));
    }
  }
  return items;
}

/** Dispatch by source type. `body` is text for rss, parsed JSON otherwise. */
export function parseSource(src, body, now = Date.now()) {
  return parseRaw(src, body, now).map(classify);
}

function parseRaw(src, body, now) {
  switch (src.type) {
    case 'rss': return parseRss(src, body, now);
    case 'hn': return parseHn(src, body, now);
    case 'hf-models': return parseHfModels(src, body, now);
    case 'github': return parseGithub(src, body, now);
    case 'hf-papers': return parseHfPapers(src, body, now);
    case 'hf-spaces': return parseHfSpaces(src, body, now);
    case 'statuspage': return parseStatus(src, body, now);
    default: throw new Error(`Unknown source type ${src.type}`);
  }
}
