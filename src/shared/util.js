// Small, pure helpers shared by the background worker, pages and tests.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };

export function decodeEntities(s = '') {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;   // out of range would throw
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export function stripTags(s = '') {
  return decodeEntities(String(s).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

// Query parameters that say WHICH page it is (HN item?id=, YouTube watch?v=, WordPress ?p=). The rest is tracking.
const IDENTITY_PARAMS = ['id', 'p', 'v'];

/** Canonical URL used for de-duplication: no protocol, www, tracking query, hash or trailing slash. */
export function canonicalUrl(url = '') {
  try {
    const u = new URL(url);
    const q = IDENTITY_PARAMS.filter((k) => u.searchParams.get(k)).map((k) => `${k}=${u.searchParams.get(k)}`).join('&');
    return (u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/+$/, '')).toLowerCase() + (q ? '?' + q : '');
  } catch {
    return String(url).toLowerCase();
  }
}

const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'is', 'are', 'its', 'it', 'at', 'by', 'from', 'as', 'new', 'now', 'how', 'this', 'that', 'be', 'has', 'have', 'will', 'says', 'say']);

export function titleTokens(title = '') {
  const words = title.toLowerCase()
    .replace(/[\u2010-\u2015\u2212]/g, '-')        // typographic hyphens/dashes ("GPT‑6.3" uses U+2011)
    .replace(/['’]s\b/g, '')
    .split(/[^a-z0-9.+-]+/)
    .map((w) => w.replace(/^[.+-]+|[.+-]+$/g, ''))
    .filter(Boolean);
  const out = new Set(words.filter((w) => w.length > 1 && !STOP.has(w)));
  // Product + version written apart ("Nano Banana 3", "GPT 5", "Llama 4.1") → also "banana3", "gpt5", "llama4.1",
  // so it matches like a model name. Years ("in 2027") are not versions.
  for (let i = 1; i < words.length; i++) {
    const [prev, w] = [words[i - 1], words[i]];
    if (/^\d{1,3}(\.\d+)?$/.test(w) && /^[a-z]{2,}$/.test(prev) && !STOP.has(prev)) out.add(prev + w);
  }
  // "gpt-6" ≡ "gpt 6" ≡ "gpt6"
  for (const w of [...out]) { const m = w.match(/^([a-z]{2,})-(\d{1,3}(\.\d+)?)$/); if (m) out.add(m[1] + m[2]); }
  return out;
}

/** Jaccard similarity of two headlines' significant words (0..1). */
export function titleSimilarity(a, b) {
  const A = titleTokens(a), B = titleTokens(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

/**
 * True when two headlines are about the same story: high word overlap, or they share a
 * model/product name with a version number (e.g. "gpt-6.3", "qwen4") plus another keyword.
 */
export function sameStory(a, b) {
  const sim = titleSimilarity(a, b);
  if (sim >= 0.55) return true;
  const A = titleTokens(a), B = titleTokens(b);
  const shared = [...A].filter((w) => B.has(w));
  // Same named model/version (e.g. "gpt-6.3", "banana3") plus some context.
  const hasModel = shared.some((w) => /[a-z]/.test(w) && /\d/.test(w));
  if (hasModel && shared.length >= 2 && sim >= 0.1) return true;
  // Same people/companies/topic told with different words. Thresholds were tuned on live headlines:
  // they merge "Jensen Huang … chip diversion" (TechCrunch) with "… chip smuggling" (The Verge)
  // but keep "Nvidia cuts Jensen Huang's salary" separate.
  return (shared.length >= 4 && sim >= 0.25) || (shared.length >= 3 && sim >= 0.35);
}

/**
 * When an item "happened" for ranking. Trending items (rankTs = when we first saw them trend) can
 * rank at most 1 day newer than their creation, so a week-old repo can't bury today's news.
 */
export const sortKey = (it) => (it.rankTs ? Math.min(it.rankTs, (it.ts || 0) + 86400e3) : it.ts || 0);

/** Id of the "something is degraded" placeholder a status page gets when it names no incident. */
export const degradedId = (sourceId) => `${sourceId}:${hashId('degraded')}`;

export function timeAgo(ts, now = Date.now()) {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return 'now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}

export function compactNumber(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'k';
  return String(n);
}

export function hashId(s) {
  // Small stable string hash (FNV-1a) → base36 id.
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

export function startOfDay(ts = Date.now()) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
