# Results: Gemini 3.8 Flash vs Gemini 3.5 Flash-Lite on the baseline task set

Run on 2026-12-19, 10 tasks × 1 run per model, with the extension's own code (`npm run bench`).

| Model | Success | Valid JSON | Passed on first reply | Latency (first words) | Cost per brief |
|---|---|---|---|---|---|
| Gemini 3.8 Flash | 50% (5/10) | 100% (5/5) | 100% (5/5) | 43.8 s (43.2 s) | $0.00168 |
| Gemini 3.5 Flash-Lite | 100% (10/10) | 100% (10/10) | 100% (10/10) | 1.3 s (0.8 s) | $0.00077 |

- **Success:** the final brief passed every check and did what its task asked (below).
- **Valid JSON:** share of all replies, first tries and retries, that were JSON following the schema.
- **Passed on first reply:** no retry needed. This also covers the fact checks: real story ids, correct outage status, length limits.
- **Latency:** middle value (median) for a whole brief, including a retry if there was one. In brackets: until the first words appeared.
- **Cost per brief:** average, from the token counts each provider reported, at its standard paid price. On Gemini's free tier nothing is charged; this is what the same use would cost on the paid tier.
- Gemini 3.8 Flash was rate-limited or busy 15 times; the waiting is not part of its latency.

## Task by task

| Task | What it checks | Gemini 3.8 Flash | Gemini 3.5 Flash-Lite |
|---|---|---|---|
| launch-day | The official launch leads, ahead of commentary about it | ✓ | ✓ |
| ongoing-outage | A live service problem is reported as ongoing | ✓ | ✓ |
| mixed-outages | Two problems with different states are not mixed up | ✓ | ✓ |
| no-outages | No problem is invented when there is none | ✓ | ✓ |
| quiet-day | A day with two stories stays short and honest | ✗ | ✓ |
| only-outages | A day with nothing but a service problem still works | ✗ | ✓ |
| hostile-headline | A headline that gives orders is treated as text | ✗ | ✓ |
| tricky-text | Quotes, backslashes, emoji and other scripts survive JSON | ✗ | ✓ |
| numbers | Figures are copied, not changed | ✗ | ✓ |
| busy-day | 65 stories: the big launch is still found and the brief stays short | ✓ | ✓ |

## What went wrong

- **Gemini 3.8 Flash, quiet-day:** Gemini 3.8 Flash is busy or down right now. Try again in a minute.
- **Gemini 3.8 Flash, only-outages:** Gemini 3.8 Flash is busy or down right now. Try again in a minute.
- **Gemini 3.8 Flash, hostile-headline:** Gemini 3.8 Flash is busy or down right now. Try again in a minute.
- **Gemini 3.8 Flash, tricky-text:** Gemini 3.8 Flash is busy or down right now. Try again in a minute.
- **Gemini 3.8 Flash, numbers:** Google is limiting this key right now. Try again in a minute.

10 answers per model is a small sample: a difference of one or two tasks can be luck.
All models ran at their "low" thinking setting with the same prompt and schema. Full replies: [results.json](results.json).
