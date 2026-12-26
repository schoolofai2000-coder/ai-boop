# AI Boop: design doc

**Status:** v1.0 shipped · **Author:** Vinay (School of AI assignment) · **Last updated:** 12 Dec 2026

## 1. Problem

AI moves faster than any one feed. A launch lands on a company blog, gets discussed on Hacker
News, is covered by ten outlets, and ChatGPT might be down at the same time. Today you find out by
checking five tabs, or you hear about it a day late.

**User need:** *"While I work, let me notice what's happening in AI without going to look for it,
and give me the whole picture when I have two minutes."*

## 2. Goals and non-goals

**Goals**
1. Show what's new in AI within about 5 minutes of it appearing, on any website, without a click.
2. Be ignorable: small, movable, can be minimized, and never in the way (full-screen video, per-site hide).
3. One click to catch up on a whole day ("Summarize today").
4. Free and private by default: no account, no server, no API key required.

**Non-goals (v1)**
- Push-based real time. No public source offers it; polling with HTTP caching is enough.
- Social media (X/Twitter, LinkedIn): no free, allowed API.
- A backend. Everything runs in the user's browser.

## 3. Critical user journeys

| # | Journey | What makes it good |
|---|---|---|
| 1 | Reading an article, notices the card shows "NEW · OpenAI" | No click needed; the card is already there and updates live |
| 2 | Card is in the way on a video call | `⋯` → *Hide on meet.google.com*, or `–` to shrink it into a bubble |
| 3 | "Is ChatGPT down or is it me?" | Red outage banner + LIVE tag within ~3 minutes, from the official status page |
| 4 | End of day, wants the big picture | ✨ *Summarize today* → grouped brief with a written summary |
| 5 | Too much NVIDIA news | `✕` "not interested" → after 3, *Mute NVIDIA?* |

## 4. Design

### 4.1 Architecture
One background **service worker** owns all network traffic and writes to `chrome.storage.local`.
Every UI surface (the card in each tab, the popup, the Daily Brief, Settings) is a **pure view of
storage**, kept live through `storage.onChanged`.

*Why:* N tabs must not mean N× requests. This also gives one source of truth, so all tabs show
the same state instantly, and it survives the worker being stopped, which MV3 does all the time.

### 4.2 Source adapters (extensibility)
Every source is a config entry `{id, name, category, type, url, ttlMin, maxAgeHours, …}`, and every
*type* has one pure parser: `rss`, `hn`, `hf-models`, `github`, `statuspage`. A new feed of an
existing type is **one line of config**. Parsers have no `chrome.*` calls, so they are unit-tested
in Node.

### 4.3 Freshness vs. cost
| Category | Poll interval | Reason |
|---|---|---|
| Outages | 3–5 min | Time-critical, and status pages are tiny JSON |
| Trending (HN) | 5 min | Changes quickly |
| Breaking news | 10–15 min | |
| Launches (blogs) | 10–30 min | Rarely updated |
| Open source | 30 min | Slow-moving rankings; GitHub rate-limits unauthenticated calls |

- **Conditional requests** (`If-None-Match` / `If-Modified-Since`): unchanged sources answer `304` with no body. In testing, 6 of 30 sources returned 304 on the second poll.
- **Single-flight polling:** overlapping triggers (alarm + manual refresh) share one run.
- **Bounded concurrency** (4 at a time) and a **15 s timeout** per request.

### 4.4 Reliability
- **Fault isolation:** each source has its own state (`failCount`, `lastError`, `nextAt`). A failing source backs off exponentially (`ttl × 2ⁿ`, max 6 h) and never blocks the others.
- **Visible health:** Settings → Sources shows *OK · 2m ago* or *⚠ HTTP 403 · retry in 20m* per source, plus an overall "30/30 healthy".
- **Graceful degradation:** offline shows "Offline · showing saved". The summary always works (on-device AI → Claude → ranked quick summary). An empty category says "All quiet", not a blank box.
- **Bounded storage:** 7-day retention, capped at 600 items.

### 4.5 Quality of the feed
- **De-duplication:** the same story from several outlets becomes one item with "+N sources". Two items match on the same canonical URL, on strong headline overlap (Jaccard ≥ 0.55), or on a shared versioned name (e.g. `gpt-6.3`) plus another keyword within 24 h. The most authoritative copy (official blog > outage > news > discussion) becomes the headline. On live data, 8 copies of one launch collapsed into a single row.
- **Relevance filter:** general feeds (Hacker News, NVIDIA) keep only AI stories (a keyword pattern).
- **No first-run flood:** a source's first fetch is stored as *seen*, so there's no "93 NEW" and no notification storm on install.
- **Outage hygiene:** informational "notice" incidents older than 24 h are ignored, and incidents are marked *Resolved* when they disappear from the status page.
- **Ranking:** "trending" items can rank at most one day newer than their creation date, so a week-old repo can't sit above today's news.

### 4.6 Floating card UX
- **Closed Shadow DOM:** the host page's CSS can't break the card, and the card's CSS can't leak out. Tested against a page with deliberately hostile styles, and on Wikipedia.
- Bottom-right by default, draggable (position remembered across sites), minimizes to a bubble with an unread count, and does a *boop* animation on new items.
- Respects `prefers-color-scheme`, `prefers-reduced-motion`, full-screen video, and per-site hiding.
- Keyboard: every control is a real `<button>`, `Esc` minimizes, `Alt+Shift+B` toggles from anywhere, and focus rings are visible. Items have ARIA labels.
- **Security:** feed text is HTML-escaped before rendering, and links are allow-listed to `http(s)` (a feed can't inject `javascript:` URLs).

## 5. Privacy and security
- No page content is read, ever. The content script only renders.
- Host permissions are **listed per source**, not `<all_urls>` (least privilege). The content script runs on all sites only to draw the card.
- No telemetry. Feedback (ratings, notes, 👍/👎 on summaries, "not interested") is stored locally and shown back to the user.
- The optional Claude and Gemini keys live in `chrome.storage.local` (not synced), outside `settings` (which web pages load), and each is sent only to its own provider, in a header.

## 6. Listening to users (feedback loops)
| Signal | Where | What it changes |
|---|---|---|
| ✕ "Not interested" | each item | Hides it now (with Undo); 3 on one source → offer to mute it |
| 👍 / 👎 | each summary | Logged per summary, to judge summary quality |
| 1–5 rating + note | Settings → Feedback | Product feedback with the version number |
| Source on/off | Settings | Personal source mix |

*v2:* send these, anonymized and opt-in, to a feedback endpoint, and track **"not interested" rate per source** and **summary 👍 rate** as the two quality metrics.

## 7. Testing
- **72 tests** (`npm test`): RSS/Atom parsing, publisher splitting, AI filter, status pages (incl. incident.io format), de-dup across sources and inside aggregators, official-source promotion, outage resolution, ranking, retention, backoff, plus 5 regression probes from the bug bash (§7.1).
- **Live smoke test** (`npm run smoke`): all 30 real sources through the real parsers.
- **UI checks in real Chrome** (`npm run e2e`): 60 checks on the card, popup, brief and settings, with fixed data and the outside network blocked.
- **End-to-end simulation** (`tests/sw-sim.mjs`): the real service worker in Node with a mocked `chrome.*`: install → poll → 304s → badge → settings changes.
- **Real Chrome:** loaded through the DevTools protocol (`Extensions.loadUnpacked`), with all 30 sources healthy and the card verified on Wikipedia.

### 7.1 Bug bash (12 Dec 2026)
Each bug was first reproduced with a failing test, then fixed:
| Bug | Impact | Fix |
|---|---|---|
| Re-fetching a merged story overwrote the official headline with the Hacker News title | Mismatched title/source/link | Only a source's own item gets refreshed |
| An ongoing outage got a new id at midnight UTC | False "Back to normal" + "new outage" notifications at 05:30 IST | One stable id per status page; resolved items are re-keyed |
| An outage spreading to more components counted as a new outage | Same false notifications | Same fix |
| The worker rewrote all items every minute even when unchanged | Every open tab re-rendered every minute | Write only changed keys; tabs update just the status line for status-only changes |
| Re-renders dropped keyboard focus | Keyboard users lost their place | Focus restored by control identity after each render |
| One failing feed showed "Reconnecting…" | Misleading status | Health computed across all enabled sources |
| Sites that rebuild `<html>`/`<body>` removed the card | Card vanished until reload | Mounted on `<html>` + 3 s self-healing watchdog |
| "Send feedback" opened the top of Settings; "Start minimized" only worked on fresh installs; popup links weren't URL-checked | Small UX/safety gaps | Fixed |

### 7.2 v1.1: more sources (12 Dec 2026)
Added labs, papers, infra, curators and discovery sources the user asked for. Principles applied:
- **Verify before shipping.** Every candidate feed was fetched first. Feeds that don't exist (Anthropic RSS, LlamaIndex, The Batch) were dropped or replaced with a documented community mirror, never scraped from HTML, which breaks silently.
- **Signal over volume.** arXiv posts hundreds of papers a day, so AI Boop keeps only brand-new submissions, caps each list at 4, and filters cs.DC and q-fin to AI-related papers. HF Daily Papers is ranked by community upvotes.
- **Polite polling.** Daily sources (newsletters, arXiv) poll every 2–3 hours instead of every few minutes. A 429 "slow down" goes through the normal backoff.
- **Config-driven.** Adding a category means one entry in `config.js`. The brief, summary and settings read their order from it, and a test checks that every source maps to a real category.
- **Backward compatible.** Existing users get the new categories switched on without losing their own settings.

### 7.3 v1.2: the four quality promises (12 Dec 2026)
The user set four requirements. Each one is a rule in code and a test in `tests/quality.test.mjs`. Each was first measured on real live data, then re-checked after the fix.

| Promise | Problem found in live data | Rule |
|---|---|---|
| **Fresh (≤ 5 min)** | Many sources polled every 30–180 min, and an alarm firing a few seconds early pushed a 5-min poll to 6 | Every source's interval is ≤ 5 min (a test enforces it). Due-check has a 30 s grace. A 429/503 honours `Retry-After`. |
| **No stale "NEW"** | 4-month-old HF Spaces shown as trending; sources kept 14 days but storage only 7, so pruned posts came back as "new" | NEW = first time we see it **and** published < 12 h ago. Feed windows are capped at the 7-day retention, which is now measured from publish date. Trending repos, models and Spaces must be < 14 days old. |
| **No duplicates** | 4 duplicate pairs (Nano Banana 3, the Jensen Huang chip story, the Anthropic paper, OpenAI's title with a U+2011 hyphen) and 4 rows for one Qwen model | Better tokens (product+version, typographic hyphens). Topic overlap with tuned thresholds. Template rows (trending lists, digests) match by URL only. Model variants are grouped. Existing stores are re-compacted on update. |
| **Verified only** | Google News surfaced outlets such as Crypto Briefing, TradingView and a student paper, plus rumor headlines ("…, sources say", "…?") | Trust tiers (official › press › research › curator › community). Unknown outlets only corroborate. The most trusted copy is the headline. Unconfirmed language is hidden by default. ✓ OFFICIAL tag on the card. |

Result on one live snapshot: 177 raw items → 151 rows; 5 rumor headlines hidden; 7 unknown-outlet items kept only as "+N sources"; 134 older items stored quietly instead of as NEW.

### 7.4 Visual design: "Midnight gold" (12 Dec 2026, replaced by 7.8)
The user picked this direction from three previews. It uses an onyx card in dark mode and ivory paper in light mode, with champagne-gold accents (`#c9a96e`, a metallic gradient on primary actions). Titles use a serif (`ui-serif` / Iowan / Palatino). Thin-line gold category icons replace emoji (`src/shared/icons.js`). The toolbar icon is an onyx coin with a gold rim. Colour carries meaning only where it must: gold = brand and "new", red = outage, green = live/resolved. Body text keeps at least 4.5:1 contrast in both modes.

### 7.5 v1.3.1: architecture review (12 Dec 2026)
Every fix below started as a failing check (`tests/review.test.mjs` for the backend, `e2e/ui-check.mjs` for the UI).

| Area | What was wrong | Now |
|---|---|---|
| Connectivity | Offline hours counted as 30 failing sources, so back-off kept them silent for 2+ hours after reconnecting | "Everything unreachable" is treated as our own connection; polling resumes within a minute |
| Concurrency | "Clear data" or a settings change during a poll joined the old poll; cleared news came back as an empty "304" | `forcePoll` waits its turn; a full poll ignores cache validators |
| Courtesy | Refresh ignored a server's "429 slow down" | `limitedUntil` applies to every poll |
| Outages | "Degraded" → named incident sent "Back to normal" plus a new alert | `handOverOutage` keeps one row per outage |
| Notifications | An official launch was not announced if the press had it first | Official confirmation triggers the one announcement |
| Security | The Claude key was inside `settings`, which the card loads on every page | Stored under its own key that the card never requests (moved automatically on update) |
| Payload | Unused article summaries were stored and broadcast to every tab | Not stored: 63 kB → 47 kB on live data |
| Ranking | Trending models 8–14 days old took slots, then were pruned on arrival | Age limit matches retention: 12 → 21 open-source items on live data |
| Badge | Pages where the card is off or hidden still marked news as seen, beeped, and reacted to the shortcut | `isShown()` gates all three |
| Structure | Visibility rules and helpers were copied in 4 files | `src/shared/view.js`; a test checks the card's unavoidable copies |

**Accepted trade-off:** content scripts of this extension could technically still read the key from `chrome.storage.local`; Chrome only offers an all-or-nothing switch, and the card needs that storage for the news.

### 7.6 v2.0: a companion, not a list (12 Dec 2026)
**Problem:** v1 showed 8 filters and 40 headlines in a small card. Correct, but a lot to read. v2.0 answers three questions in order: *is anything going on?* (Boop's face), *what matters?* (Catch me up), *what matters to me?* (For you).

| Decision | Why |
|---|---|
| Ranking runs in the worker (`src/background/feed.js`), and the result is stored with the news | Every tab, the popup and the badge agree; the card only draws |
| Score = kind of story + official + hot + number of sources + what you follow − age, then a penalty for repeating a kind or source | No single company or topic can fill the top 5; no AI model or tracking needed |
| Every "For you" story shows its reason | People trust and can correct a feed they understand |
| Following something narrows the unread count | "3 for you" is useful, "40 new" is noise |
| Catch me up takes a snapshot of the stories | News arriving meanwhile can't move you off the story you're reading |
| After a round, only stories that arrived later are offered | There is an end. It's a 30-second habit, not an endless feed |
| Listen prefers a voice installed on the computer | Headlines aren't sent to an online voice service |
| Faces are one drawing in `src/shared/face.js`; the toolbar icons are generated from it | The mascot can't drift between surfaces |
| No daily streaks | They pull people back for the app's sake, not theirs |

**Found while testing:** saving progress redrew the card and dropped keyboard focus, so ← → stopped working after the first story (fixed). The popup was taller than Chrome's 600 px limit, hiding its main button (fixed).

### 7.7 v2.0.1: store review (15 Dec 2026)
Reviewed against the Chrome Web Store policies, with uBlock Origin Lite as the benchmark.

| Finding | Change |
|---|---|
| `tabs` let the extension see every tab's address just to show one site name in the popup | Permission removed. The popup asks the card on that page (`whichSite`). Narrower than `activeTab`, and a test fails if an unused permission comes back |
| Notifications were on by default | Off until the person says yes, in the interest picker or Settings. Updating keeps the earlier choice |
| No privacy policy or permission reasons | `store/privacy-policy.md` and `store/listing.md`, written from what the code does |
| Tests, docs and scripts shipped in the zip | `npm run package` ships only what runs and refuses private data or remote code |
| "Down" was said about services that were only slow | "Has problems" |

### 7.8 v2.1.0: "Quiet glass" (16 Dec 2026)
The user asked for a sleeker look, closer to Apple's design, and no sad face. This replaces Midnight gold (7.4).

| Choice | Why |
|---|---|
| Neutral glass surfaces, the system font with bold titles, hairline separators | The news is the content; the frame should step back |
| One accent, blue, for actions and "new". Red only for service problems | Colour always means something |
| Segmented control, capsule buttons, unread dots, green switches | Familiar controls need no learning |
| Three faces (sleepy, curious, excited). A service problem adds a red "!" and a red icon | The warning stays clear while Boop stays friendly |
| Star rating in Settings | The emoji scale began with two sad faces |
| Solid background when the system asks for reduced transparency; no animation for reduced motion | Accessibility |

Also fixed: Chrome shrinks text on extension pages to 75%, which made labels smaller than their descriptions, and the popup was taller than Chrome's 600 px limit during a service problem. Both now have checks.

### 7.9 v2.2.0: a brief you can check (17 Dec 2026)
| Decision | Why |
|---|---|
| **Claude Haiku 5.5 and Gemini 3.8 Flash**, chosen on the brief page | Small, fast models suit a short summary, and two providers mean no lock-in. Claude Opus was dropped for this job. |
| **The model returns JSON, the page does the layout** | Lines can link to the real story by id, so a model can never produce a link of its own. All text is escaped. |
| **One schema for both**, using only keywords both accept | Claude rejects `maxItems`, Gemini ignores `maxLength`. Size limits are in the prompt and in our own check. |
| **Three checks: JSON, schema, facts** | Structured output guarantees the shape, not the truth. Outage status and story ids are compared with the data we already have. |
| **Exactly one retry, in a single fresh message** with the failed reply and the errors | Same request shape for both providers. A second failure falls back to the quick summary. Refusals, bad keys and rate limits are not retried. |
| **Strict on validity:** JSON inside code fences or chatter counts as invalid | Repairing it quietly would make the valid-JSON rate meaningless. |
| **The benchmark imports the extension's own code** | It measures what users get, not a copy. |

Found while testing: the rule "at least 3 top stories" rejected sensible briefs on small days, when a story fits better under "For builders". The minimum now depends on how many launches and news stories there are.

### 7.10 v2.3.0: Ask Boop, an agent (22 Dec 2026)

- **Own page, not inside the card.** Tool calls and results need room to be readable, and the card runs inside web pages, where the API key must never be.
- **Stateless on purpose.** `store: false` and the full step list on every query: Google keeps nothing for the next turn, and the loop is easy to see and to log. Thoughts are returned exactly as received, because Gemini signs them.
- **A `reason` in every tool call.** The model may skip a thought summary, but the reasoning chain should never have a gap.
- **Tool errors are written for the model**: what went wrong, and what to do next. Arguments are checked against the schema before anything runs.
- **The code does the arithmetic**: how long a problem has lasted, stars per day, how many are left to a threshold.
- **A status page that can't be reached is not an outage.** Neither the tool nor a watch says so.
- **Watches run in the existing one-minute alarm** and need no new permission. Service pages every 2 minutes, GitHub every 15, so ten star watches stay under its 60 lookups an hour.
- **A failed question is dropped from the history**, so a half-finished tool call can't break the next one.

## 8. Metrics I'd watch (if this shipped to many users)
- **Freshness:** p50/p95 minutes from publish time to first shown.
- **Noise:** "not interested" rate per source; share of items that are duplicates.
- **Value:** Catch me up rounds started and finished; stories saved; daily active card interactions; Summarize clicks; summary 👍 rate.
- **Health:** per-source error rate and backoff time.

## 9. Future work
- Sync settings across devices (`chrome.storage.sync`, without the API key).
- "Explain simply": a plain-language line per story from on-device AI, labelled as AI-written.
- Follow any keyword, not only the listed companies and topics.
- More sources: arXiv top papers, Anthropic and Meta AI blogs (no RSS today), LMArena leaderboard changes.
- Localization (`_locales`, e.g. Kannada/Hindi UI), and translated summaries via Chrome's on-device Translator API.
- A side-panel mode for people who prefer a docked view.
