# AI Boop — what's happening in AI, right now

AI Boop is a Chrome extension that puts a small floating card in the corner of every website.
The card shows what is happening in the AI world **as it happens**: official launches, trending
discussions, open-source hits, outages, and breaking news. It updates by itself every few minutes.
Its mascot, **Boop**, shows the mood at a glance, and **Catch me up** tells you the five biggest stories in about 30 seconds.

![AI Boop, For you](docs/screenshot.png) ![Catch me up](docs/catch-me-up.png)

## Features

| | |
|---|---|
| **Boop, a mascot with moods** | 😴 sleepy = all quiet · 🙂 curious = news for you · 😄 excited = a launch · a red mark = an AI service has problems. On the bubble, the card and the toolbar icon. |
| **Catch me up** | The five biggest stories, one at a time. `←` `→` to move, **Listen** to have them read aloud by your computer's own voice, **Save** for later. Afterwards only newer stories are offered. |
| **For you** | Tap the companies and topics you care about. Every story says why it's there ("Because you follow Anthropic"). The unread count follows your interests too. |
| **Saved** | Keep up to 100 stories, for as long as you like. |
| **Floating live card** | Bottom-right on every site. Drag it anywhere; it remembers where you put it. |
| **Minimize to a bubble** | Click `–`, press `Esc`, or press `Alt+Shift+B`. The bubble shows a count of new updates and does a little *boop* bounce when something arrives. |
| **Everything: 8 categories, 30 sources** | 🚀 Launches (Anthropic, OpenAI, Google AI, DeepMind, Hugging Face, NVIDIA) · 📰 Breaking (Google News, TechCrunch, The Verge) · 🛠️ Dev & infra (vLLM blog + releases, LangChain, PyTorch, Anthropic Engineering, Product Hunt AI) · 📄 Papers (Hugging Face Daily Papers, arXiv cs.AI / cs.DC / q-fin, AI papers only) · 🔥 Trending (Hacker News) · ⭐ Open source (Hugging Face trending models & Spaces, GitHub) · ✍️ Curators (Simon Willison, Ahead of AI by Sebastian Raschka, TLDR AI) · 🔴 Outages (ChatGPT/OpenAI, Claude, Perplexity, GitHub Copilot status pages) |
| **Fresh: every 5 minutes or less** | Outage pages every 2 min, breaking news and Hacker News every 3, everything else every 5. Most checks are a tiny "nothing changed" (304) reply. |
| **No stale "NEW"** | Only things published in the last 12 hours can be NEW, raise the badge or notify. Old posts found late, and old models that are trending again, are never presented as new. |
| **One story, one row** | The same launch reported by 7 outlets shows once, as the official post, with "+6 sources". Quantized re-uploads of a trending model count toward the original. |
| **Verified only** | **✓ OFFICIAL** marks posts from the company or project itself. Google News outlets outside a trusted-newsroom list can only *corroborate* a story, never start one. Rumors, leaks, "sources say" and question headlines are hidden (Settings → *Show unconfirmed reports*). |
| **Outage alerts** | Boop gets a red mark, and the outage leads the list with a Live tag, while ChatGPT or Claude is having problems; "Resolved ✓" when it's over. |
| **Daily Brief** | Everything from the last 24 hours, today or yesterday, grouped by category, with a written summary. |
| **Ask Boop, an agent** | Ask a question. Boop picks its tools, shows every step and answers from live data. It can also keep watching something and notify you. |
| **AI summary, your choice of model** | **Claude Haiku 5.5** or **Gemini 3.8 Flash** with your own API key: the brief appears while it is being written, and every reply is checked. Or Chrome's built-in on-device AI (free, private). Without any of them, a quick ranked summary always works. |
| **Learns from you** | `✕` on any item = "not interested" (with Undo). Hide 3 from the same source and AI Boop offers to mute it. |
| **Notifications** | Off until you turn them on. Only for big moments: official launches and outages. Never for the backlog on first install. |
| **Respectful** | Hide the card per site (e.g. video calls), it hides itself in full-screen video, and it supports dark mode, keyboard use, screen readers, and reduced motion. |

## Install (2 minutes)

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode** (top-right).
3. Click **Load unpacked** and pick this `ai-boop` folder.
4. Pin it: click the puzzle icon in the toolbar → 📌 next to **AI Boop**.
5. Open any website. The card appears within a few seconds.

## How it works

```
                 ┌──────────────── background service worker (one per browser) ───────────────┐
 30 public  ───► │ scheduler (chrome.alarms, every 1 min) → which sources are due?             │
 sources         │ fetcher: ETag/If-Modified-Since, 15 s timeout, 4 at a time, backoff on error │
 (RSS, JSON,     │ parsers: RSS/Atom, Hacker News, Hugging Face, GitHub, Statuspage            │
 status pages)   │ store: merge → de-duplicate → resolve outages → prune (7 days / 1000 items) │
                 │ feed: rank for you → top stories · toolbar badge and mood · notifications   │
                 └───────────────────────────────┬─────────────────────────────────────────────┘
                                                 │ chrome.storage.local (single source of truth)
                       ┌─────────────────────────┼─────────────────────────┐
                 floating card (every tab)   toolbar popup       Daily Brief / Settings pages
                 Shadow DOM, live via storage.onChanged
```

- **One fetcher for the whole browser.** Tabs never fetch; they only read storage. 50 open tabs cost the same network as one.
- **Each source has its own schedule.** Status pages every 2 min, breaking news and Hacker News every 3, everything else every 5. Requests use HTTP caching, so unchanged feeds answer `304 Not Modified` with no body.
- **Failures stay local.** A broken source backs off exponentially (up to 6 h) and is shown in Settings → Sources. The others keep working.
- **Adding a source = one line** in `src/shared/config.js`.

## Ask Boop: the agent

Ask a question and Boop works it out step by step with tools, because a language model alone doesn't know today's news, can't see whether a service is down, and would guess a star count. Open it with the speech-bubble button on the card, or **Ask Boop** in the toolbar popup. It needs a Gemini key (the free one is enough).

```
 Query 1: your question ─► Gemini ─► tool call ─► tool result ─┐
 Query 2: everything so far ◄──────────────────────────────────┘
          └► Gemini ─► tool call ─► tool result ─► Query 3: everything so far ─► … ─► answer
```

- **A real loop** ([agent.js](src/agent/agent.js)). Gemini keeps no memory between calls (`store: false`), so every query sends the whole history: question, thoughts, tool calls and results. At most 6 queries per question; on the last one it must answer.
- **The reasoning is on screen**: each query, why a tool was chosen, the exact call and the full result. **Export log** saves it all.

| Tool ([tools.js](src/agent/tools.js)) | What it does | Example of its error message |
|---|---|---|
| `search_ai_news` | Searches the last 7 days of news from 30 sources | "days must be from 1 to 7, got 30. AI Boop only keeps 7 days of news, so use 7." |
| `check_service_status` | Reads the live status page of ChatGPT, Claude, Perplexity or GitHub, and works out how long a problem has lasted | "Could not reach status.claude.com. This does not mean Claude is down. Try once more…" |
| `get_github_repo_stats` | Live stars, forks, age and stars per day of a repository | "GitHub has no public repository called … Check the spelling, or find the right owner/name with search_ai_news…" |
| `create_watch` | Keeps watching for a service problem, a news story or a star count, and sends a Chrome notification | "github_stars needs a threshold: the number of stars to wait for…" |

Errors go back to the model as tool results, so it can correct itself.

### Which tools the agent used

<!-- agent:start -->
Run on 2026-12-26 with Gemini 3.5 Flash-Lite.

| Example question | Tools the agent used, in order | LLM queries | Log |
|---|---|---|---|
| Is ChatGPT, Claude, Perplexity or GitHub down right now? If so, since when? | `check_service_status` + `check_service_status` + `check_service_status` + `check_service_status` | 2 | [log](logs/1-service-status.md) |
| Which new open-source AI repo is trending this week, and how many stars does it have right now? | `search_ai_news` → `get_github_repo_stats` | 3 | [log](logs/2-trending-repo.md) |
| Tell me as soon as ChatGPT has a problem. | `create_watch` | 2 | [log](logs/3-watch.md) |
| How many GitHub stars does openai/gpt-9-turbo-max have? | `get_github_repo_stats` | 2 | [log](logs/4-tool-error.md) |
<!-- agent:end -->

## The AI brief: streamed, checked, retried once

```
 today's headlines ─► prompt + JSON schema ─► Claude Haiku 5.5 or Gemini 3.8 Flash
                                                     │ streamed reply
                       words on screen while they arrive (half-finished JSON is read as it comes)
                                                     │ reply complete
                       check: valid JSON? follows the schema? matches the real stories?
                              │ yes                        │ no
                        show the brief          ask once more, with the error message
                                                           │ still wrong
                                                quick summary, and the reason
```

- **Streaming.** Both APIs send the reply in small pieces (server-sent events). `partial-json.js` reads the unfinished JSON, so the headline shows first and each line links to its story.
- **One schema for both models** ([schema.js](src/ai/schema.js)), sent with each provider's own structured-output setting.
- **Every reply is validated here too**, even though both providers promise valid JSON. They can't promise a story id that exists, the right outage status, or a sensible length.
- **One retry.** It repeats the task and includes the failed reply and the exact error, such as `outages[0].status must be ongoing for s2, got resolved`.
- **The result is shown**: valid or not, first try or retry, seconds, cost, and the JSON itself.
- **See the retry yourself:** add `?test=retry` to the Daily Brief address. The first reply is then cut short on purpose, and the page says so.

## Results: comparing two models

<!-- bench:start -->
Run on 2026-12-19, 10 tasks × 1 per model.

| Model | Success | Valid JSON | Passed on first reply | Latency (first words) | Cost per brief |
|---|---|---|---|---|---|
| Gemini 3.8 Flash | 50% (5/10) | 100% (5/5) | 100% (5/5) | 43.8 s (43.2 s) | $0.00168 |
| Gemini 3.5 Flash-Lite | 100% (10/10) | 100% (10/10) | 100% (10/10) | 1.3 s (0.8 s) | $0.00077 |
<!-- bench:end -->

The baseline task set is [ten small news days](bench/tasks.json), each testing one thing: a live outage, no outage, a day with two stories, 65 stories, quotes and emoji, figures that must not change, a headline that gives the AI orders. The companies are invented, so a model can't answer from memory, and plain rules do the scoring ([score.mjs](bench/score.mjs)). A run also writes `bench/RESULTS.md` with every task.

```bash
npm run bench                # asks for your keys (typing stays hidden); a free Gemini key alone compares Gemini 3.8 Flash and 3.5 Flash-Lite
npm run bench -- --runs 3    # three times each, for steadier numbers
```

## Project layout

```
ai-boop/
├── manifest.json               Manifest V3
├── src/shared/config.js        categories, sources, defaults, limits (single source of truth)
├── src/shared/util.js          de-dup similarity, URLs, time formatting
├── src/shared/view.js          what is visible, unread, and Boop's mood
├── src/shared/face.js          Boop's three faces (icons are drawn from it: npm run icons)
├── src/background/
│   ├── service-worker.js       scheduling, fetching, notifications, badge, messages
│   ├── sources.js              one parser per source type
│   ├── rss.js                  RSS 2.0 + Atom parser (service workers have no DOMParser)
│   ├── store.js                pure merge / de-dup / outage-resolve / prune logic
│   └── feed.js                 pure personal ranking: "For you" and "Catch me up"
├── src/ai/
│   ├── models.js               Claude and Gemini behind one streaming function, with prices
│   ├── schema.js               the brief's JSON schema, the validator and the fact checks
│   ├── partial-json.js         reads JSON that is still arriving
│   └── write-brief.js          prompt → stream → check → one retry
├── src/agent/
│   ├── agent.js                the loop: ask → run tools → send everything back → answer
│   ├── tools.js                the four tools: names, schemas, error messages
│   ├── live-data.js            news search, status pages and GitHub, used by tools and watches
│   ├── watches.js              what the agent keeps an eye on in the background
│   ├── log.js                  the readable LLM log
│   └── ask.html, ask.js        the Ask Boop page with the visible reasoning chain
├── src/content/widget.js       the floating card (closed Shadow DOM)
├── src/popup/                  toolbar popup
├── src/brief/                  Daily Brief + summarize.js (picks the engine: on-device, Claude, Gemini or the quick summary)
├── src/options/                Settings: sources & health, hidden sites, AI, feedback, privacy
├── logs/                       LLM logs of the agent's example questions (npm run agent)
├── bench/                      baseline task set, scoring rules and the two-model benchmark
├── tests/                      unit tests, live smoke test, end-to-end service-worker simulation
└── DESIGN.md                   the design doc: goals, decisions, trade-offs
```

## Tests

```bash
npm test             # 127 tests: parsers, de-dup, outages, ranking, backoff, AI streaming, schema, retry, agent loop, tools, watches
npm run smoke        # fetches all 30 live sources through the real parsers
npm run e2e          # 98 UI checks in real headless Chromes (card, popup, brief, settings, Ask Boop); no outside network
npm run agent        # asks the agent the example questions and saves the logs (your Gemini key, real requests)
npm run bench        # compares two models on the baseline tasks (your keys, real requests)
npm run package      # builds ../store/ai-boop-store-v<version>.zip: only what runs, manifest at the top level
npm run shots        # remakes the store images from the real extension with live news
node tests/sw-sim.mjs  # runs the real service worker end to end against a mocked chrome.* API
```

## Known limitations

- Tabs that were already open when you install AI Boop show the card after you reload them.
- Pages Chrome protects (`chrome://` pages, the Chrome Web Store, the new-tab page) can't show the card.
- **Not every source has a feed.** Anthropic publishes no RSS, so AI Boop reads a community mirror of anthropic.com/news (it can lag by a few hours). LlamaIndex and The Batch have no working feed today, so they're left out rather than scraped.
- The on-device AI summary needs a one-time model download by Chrome. Until then, your Claude or Gemini key or the quick summary is used.

## Privacy

AI Boop **never reads the pages you visit**. It only draws its card on top of them. It contacts
only the public sources listed above, plus Anthropic or Google if you add a Claude or Gemini key and ask for a summary or ask Boop a question. Your question and the tool results then go to Google. There is
no account, no analytics and no tracking. News stays in `chrome.storage.local` on your
computer for 7 days, and saved stories until you remove them. Listen uses a voice installed on your computer when there is one. Chrome's install warning ("read and change data on all websites") is there
because the card has to be *drawn* on every site.
