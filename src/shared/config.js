// AI Boop — single source of truth for categories, sources and defaults.
// Adding a new source = adding one entry here (and, for a new `type`, one parser in sources.js).

// priority decides which copy of a duplicated story becomes the headline (higher wins),
// and the order categories appear in the card, the brief and settings.
export const CATEGORIES = {
  launch:     { label: 'Launches',     icon: '🚀', priority: 8 },
  outage:     { label: 'Outages',      icon: '🔴', priority: 7 },
  breaking:   { label: 'Breaking',     icon: '📰', priority: 6 },
  tools:      { label: 'Dev & infra',  icon: '🛠️', priority: 5 },
  research:   { label: 'Papers',       icon: '📄', priority: 4 },
  trending:   { label: 'Trending',     icon: '🔥', priority: 3 },
  opensource: { label: 'Open source',  icon: '⭐', priority: 2 },
  curators:   { label: 'Curators',     icon: '✍️', priority: 1 },
};
export const CATEGORY_ORDER = Object.keys(CATEGORIES).sort((a, b) => CATEGORIES[b].priority - CATEGORIES[a].priority);

// ttlMin = how often a source is polled. Freshness promise: every source at most every 5 min,
// outages every 2 min, fast news every 3. Conditional requests (ETag / If-Modified-Since) make
// most of these polls a tiny "304 Not Modified".
//
// trust = how far a source's headlines can be taken at face value:
//   official  — the company/project itself (lab blogs, project blogs, release feeds, status pages)
//   press     — established newsrooms with editorial standards
//   research  — preprint servers and paper curation (not peer-reviewed, but primary sources)
//   community — community-ranked links (HN votes, GitHub stars, Product Hunt, HF trending)
//   curator   — named experts who write their own analysis
// maxAgeHours = how old an item may be and still enter the feed (stops a blog's 5-year archive flooding in).
export const SOURCES = [
  // 🚀 Official launches (first-party blogs)
  { id: 'anthropic',  name: 'Anthropic',       trust: 'official', category: 'launch', type: 'rss', url: 'https://raw.githubusercontent.com/Olshansk/rss-feeds/main/feeds/feed_anthropic_news.xml', ttlMin: 5, maxAgeHours: 24 * 7, notify: true,
    note: 'Anthropic has no official feed; this is a community mirror of anthropic.com/news (may lag by a few hours)' },
  { id: 'openai',     name: 'OpenAI',          trust: 'official', category: 'launch', type: 'rss', url: 'https://openai.com/news/rss.xml',          ttlMin: 5, maxAgeHours: 24 * 7, notify: true },
  { id: 'google-ai',  name: 'Google AI',       trust: 'official', category: 'launch', type: 'rss', url: 'https://blog.google/technology/ai/rss/',   ttlMin: 5, maxAgeHours: 24 * 7, notify: true },
  { id: 'deepmind',   name: 'Google DeepMind', trust: 'official', category: 'launch', type: 'rss', url: 'https://deepmind.google/blog/rss.xml',     ttlMin: 5, maxAgeHours: 24 * 7, notify: true },
  { id: 'hf-blog',    name: 'Hugging Face',    trust: 'official', category: 'launch', type: 'rss', url: 'https://huggingface.co/blog/feed.xml',     ttlMin: 5, maxAgeHours: 24 * 7 },
  { id: 'nvidia',     name: 'NVIDIA',          trust: 'official', category: 'launch', type: 'rss', url: 'https://blogs.nvidia.com/feed/',           ttlMin: 5, maxAgeHours: 24 * 7, aiOnly: true },

  // 🛠️ Dev & infra (serving, frameworks, systems)
  { id: 'vllm-blog',     name: 'vLLM',                  trust: 'official', category: 'tools', type: 'rss', url: 'https://vllm.ai/blog/rss.xml', ttlMin: 5, maxAgeHours: 24 * 7 },
  { id: 'vllm-releases', name: 'vLLM releases',         trust: 'official', category: 'tools', type: 'rss', url: 'https://github.com/vllm-project/vllm/releases.atom', ttlMin: 5, maxAgeHours: 24 * 7, limit: 3, titlePrefix: 'vLLM ', exactDedupeOnly: true },
  { id: 'langchain',     name: 'LangChain',             trust: 'official', category: 'tools', type: 'rss', url: 'https://www.langchain.com/blog/rss.xml', ttlMin: 5, maxAgeHours: 24 * 7 },
  { id: 'pytorch',       name: 'PyTorch',               trust: 'official', category: 'tools', type: 'rss', url: 'https://pytorch.org/blog/feed/', ttlMin: 5, maxAgeHours: 24 * 7 },
  { id: 'anthropic-eng', name: 'Anthropic Engineering', trust: 'official', category: 'tools', type: 'rss', url: 'https://raw.githubusercontent.com/Olshansk/rss-feeds/main/feeds/feed_anthropic_engineering.xml', ttlMin: 5, maxAgeHours: 24 * 7,
    note: 'Community mirror of anthropic.com/engineering' },
  { id: 'producthunt',   name: 'Product Hunt',          trust: 'community', category: 'tools', type: 'rss', url: 'https://www.producthunt.com/feed?category=artificial-intelligence', ttlMin: 5, maxAgeHours: 48, limit: 5 },

  // 📄 Papers
  { id: 'hf-papers',  name: 'HF Daily Papers', trust: 'research', category: 'research', type: 'hf-papers', url: 'https://huggingface.co/api/daily_papers?limit=50', ttlMin: 5, maxAgeHours: 72 },
  { id: 'arxiv-ai',   name: 'arXiv cs.AI',     trust: 'research', category: 'research', type: 'rss', url: 'https://rss.arxiv.org/rss/cs.AI',  ttlMin: 5, maxAgeHours: 48, limit: 4, arxivNewOnly: true },
  { id: 'arxiv-dc',   name: 'arXiv cs.DC',     trust: 'research', category: 'research', type: 'rss', url: 'https://rss.arxiv.org/rss/cs.DC',  ttlMin: 5, maxAgeHours: 48, limit: 4, arxivNewOnly: true, aiOnly: true },
  { id: 'arxiv-qfin', name: 'arXiv q-fin',     trust: 'research', category: 'research', type: 'rss', url: 'https://rss.arxiv.org/rss/q-fin', ttlMin: 5, maxAgeHours: 48, limit: 4, arxivNewOnly: true, aiOnly: true },

  // ✍️ Curators & newsletters
  { id: 'simonw',     name: 'Simon Willison',  trust: 'curator', category: 'curators', type: 'rss', url: 'https://simonwillison.net/atom/entries/', ttlMin: 5, maxAgeHours: 24 * 7 },
  { id: 'raschka',    name: 'Ahead of AI',     trust: 'curator', category: 'curators', type: 'rss', url: 'https://magazine.sebastianraschka.com/feed', ttlMin: 5, maxAgeHours: 24 * 7 },
  { id: 'tldr-ai',    name: 'TLDR AI',         trust: 'curator', category: 'curators', type: 'rss', url: 'https://tldr.tech/api/rss/ai', ttlMin: 5, maxAgeHours: 72, exactDedupeOnly: true },

  // 🔥 Trending discussions
  { id: 'hn',         name: 'Hacker News',     trust: 'community', category: 'trending', type: 'hn', url: 'https://hn.algolia.com/api/v1/search_by_date', ttlMin: 3, maxAgeHours: 36 },

  // ⭐ Open source
  { id: 'hf-models',  name: 'Hugging Face',    trust: 'community', category: 'opensource', type: 'hf-models', url: 'https://huggingface.co/api/models?sort=trendingScore&limit=40', ttlMin: 5, maxAgeHours: 24 * 7, exactDedupeOnly: true },
  { id: 'hf-spaces',  name: 'HF Spaces',       trust: 'community', category: 'opensource', type: 'hf-spaces', url: 'https://huggingface.co/api/spaces?sort=trendingScore&limit=40', ttlMin: 5, maxAgeHours: 24 * 7, exactDedupeOnly: true },
  { id: 'github',     name: 'GitHub',          trust: 'community', category: 'opensource', type: 'github',    url: 'https://api.github.com/search/repositories', ttlMin: 5, maxAgeHours: 24 * 7, exactDedupeOnly: true },

  // 🔴 Outages (official status pages)
  { id: 'status-openai',     name: 'ChatGPT / OpenAI', trust: 'official', category: 'outage', type: 'statuspage', url: 'https://status.openai.com/api/v2/summary.json',     page: 'https://status.openai.com',     ttlMin: 2, notify: true },
  { id: 'status-claude',     name: 'Claude',           trust: 'official', category: 'outage', type: 'statuspage', url: 'https://status.claude.com/api/v2/summary.json',     page: 'https://status.claude.com',     ttlMin: 2, notify: true },
  { id: 'status-perplexity', name: 'Perplexity',       trust: 'official', category: 'outage', type: 'statuspage', url: 'https://status.perplexity.com/api/v2/summary.json', page: 'https://status.perplexity.com', ttlMin: 2 },
  { id: 'status-github',     name: 'GitHub Copilot',   trust: 'official', category: 'outage', type: 'statuspage', url: 'https://www.githubstatus.com/api/v2/summary.json', page: 'https://www.githubstatus.com',  ttlMin: 2, only: 'copilot' },

  // 📰 Breaking news
  { id: 'gnews',      name: 'Google News',     trust: 'per-publisher', category: 'breaking', type: 'rss', url: 'https://news.google.com/rss/search?q=%22artificial+intelligence%22+OR+OpenAI+OR+Anthropic+OR+%22Google+Gemini%22+when:1d&hl=en-US&gl=US&ceid=US:en', ttlMin: 3, maxAgeHours: 30, limit: 15, splitPublisher: true },
  { id: 'techcrunch', name: 'TechCrunch',      trust: 'press', category: 'breaking', type: 'rss', url: 'https://techcrunch.com/category/artificial-intelligence/feed/', ttlMin: 3, maxAgeHours: 48 },
  { id: 'verge',      name: 'The Verge',       trust: 'press', category: 'breaking', type: 'rss', url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml', ttlMin: 3, maxAgeHours: 48 },
];

// What a person can follow. `match` is tested against the headline (and the source name of official posts).
// Case-sensitive where the word also means something else (meta-learning, "XAI" = explainable AI).
export const COMPANIES = {
  openai:    { label: 'OpenAI',    match: /\b(openai|chatgpt|gpt-?\d[\w.]*|codex|sora)\b/i },
  anthropic: { label: 'Anthropic', match: /\b(anthropic|claude)\b/i },
  google:    { label: 'Google',    match: /\b(google|deepmind|gemini|gemma|nano banana|notebooklm)\b/i },
  meta:      { label: 'Meta',      match: /\bMeta(?![\s-]?([Ll]earn|[Aa]naly|[Dd]ata|[Pp]rompt))\b|\bLlama\b/ },
  microsoft: { label: 'Microsoft', match: /\b(microsoft|copilot|azure)\b/i },
  nvidia:    { label: 'NVIDIA',    match: /\b(nvidia|jensen huang|cuda)\b/i },
  mistral:   { label: 'Mistral',   match: /\b(mistral|codestral|mixtral)\b/i },
  deepseek:  { label: 'DeepSeek',  match: /\bdeepseek/i },
  qwen:      { label: 'Qwen',      match: /\b(qwen[\w.]*|alibaba)\b/i },
  xai:       { label: 'xAI',       match: /\bxAI\b|\bGrok\b/ },
};
export const TOPICS = {
  launch: 'New launches', breaking: 'Breaking news', tools: 'Dev tools', research: 'Research papers',
  opensource: 'Open source', trending: 'Hot discussions', curators: 'Expert picks',
};

export const DEFAULT_SETTINGS = {
  follows: { companies: [], topics: [] },   // what "For you" is built from
  onboarded: false,              // has the person picked (or skipped) interests?
  enabled: true,                 // show the floating card on web pages
  hiddenSites: [],               // hostnames where the card is hidden
  categories: { launch: true, outage: true, breaking: true, tools: true, research: true, trending: true, opensource: true, curators: true },
  disabledSources: [],           // source ids the user turned off
  notifications: false,          // big launches + outages; off until the person says yes
  sound: false,                  // soft "boop" sound on new items
  startMinimized: false,
  showUnconfirmed: false,        // rumors, leaks, "sources say", question headlines
  aiProvider: 'auto',            // 'auto' (on-device first, then a key) | 'ondevice' | 'claude' | 'gemini' | 'off'
};

export const LIMITS = {
  maxStoredItems: 1000,
  maxTtlMin: 5,                  // freshness promise, enforced by a test
  newWindowHours: 12,            // only things published in the last 12 h can be "NEW" (badge, tag, notification)
  trendingMaxAgeDays: 7,         // a "trending" repo/model/Space must be this new (≤ retentionDays, or it is pruned on arrival)
  manualGapMs: 10e3,             // repeated Refresh clicks don't re-fetch what was fetched seconds ago
  dueGraceMs: 30e3,              // alarms fire ±a few seconds; don't let that turn a 5-min poll into 6
  retentionDays: 7,
  fetchTimeoutMs: 15000,
  maxBackoffMin: 6 * 60,
  concurrency: 4,
  hotPoints: 300,                // HN score that earns a 🔥 HOT tag
  notifyMaxAgeMin: 180,          // never notify about something older than 3h
};

// Publishers that are the AI labs themselves: their posts count as official launches wherever they appear.
export const OFFICIAL_PUBLISHERS = /^(openai|anthropic|anthropic news|google|google blog|google deepmind|deepmind|meta|meta ai|nvidia|nvidia blog|hugging face|microsoft|mistral ai|xai)$/i;

// Words that mark a headline as AI-related (used to filter general feeds like Hacker News).
export const AI_PATTERN = /\b(a\.?i\.?|ai[- ]powered|artificial intelligence|llms?|gpt[\w.-]*|chatgpt|openai|anthropic|claude|gemini|gemma|deepmind|mistral|llama|copilot|agentic|ai agents?|machine learning|deep learning|neural|transformers?|diffusion|hugging ?face|deepseek|qwen|grok|x\.ai|xai|perplexity|rag|inference|fine-?tun\w*|embeddings?|multimodal|reasoning models?|foundation models?|cuda|tpus?|gpus?|sora|midjourney|stable diffusion|nvidia)\b/i;

// Newsrooms trusted to originate a Breaking item from Google News. Other outlets can only *corroborate*
// a story a trusted source already reported (they add to "+N sources" but never create an item).
export const TRUSTED_OUTLETS = /^(the )?(reuters|bloomberg(\.com)?|associated press|ap news|afp|financial times|ft|the wall street journal|wall street journal|wsj|new york times|nytimes|washington post|guardian|bbc( news)?|cnbc|cnn|npr|axios|the information|politico|semafor|economist|time|the atlantic|fortune|business insider|fast company|the verge|techcrunch|wired|ars technica|venturebeat|mit technology review|ieee spectrum|engadget|zdnet|cnet|the register|geekwire|siliconangle|tom's hardware|9to5mac|9to5google|macrumors|platformer|404 media|the decoder|quartz|newsweek|nature|science|new scientist|nikkei asia|south china morning post|al jazeera|the hindu|hindustan times|indian express|economic times|the economic times|mint|livemint|business standard|moneycontrol|ndtv|times of india|inc42|analytics india magazine)$/i;

// Headlines that report something as unconfirmed: rumors, leaks, anonymous sourcing, speculation, questions.
// Hidden by default (Settings → "Show unconfirmed reports"). Official, research and curator sources are exempt.
export const UNCONFIRMED_PATTERN = /\b(reportedly|rumou?rs?|rumou?red|leak(s|ed)?|unconfirmed|allegedly|alleged|sources (say|said|tell)|people familiar|according to (a )?sources?|insiders? say|speculat\w*|in talks|weighs|mulls|plotting|could|might)\b|\?["”’']?\s*$/i;
