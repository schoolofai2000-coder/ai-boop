# Ask Boop: agent log

Recorded 2026-12-26 00:12 UTC with Gemini 3.5 Flash-Lite. Made with `npm run agent`: the extension's own agent and tools, on live data.

## Question: Which new open-source AI repo is trending this week, and how many stars does it have right now?

**Tools used:** search_ai_news → get_github_repo_stats

### Query 1

**Sent to the LLM:** the instructions, the four tools and the whole history so far, 1 step (question).

**LLM response** (1.4 s, 1139 tokens in, 46 out):

Reason: Find the top trending open-source AI repository this week

**Tool call:** `search_ai_news`

```json
{
  "days": 7,
  "kind": "github_repos",
  "query": "''"
}
```

**Tool result** from `search_ai_news` (worked, 0.0 s):

```json
{
  "found": 6,
  "stories": [
    {
      "title": "thom-heinrich/piratecontextprotocol — A link is all you need to connect your LLM to anything you control. That's the premise beh",
      "source": "GitHub",
      "published": "2026-12-20T12:23:43.000Z",
      "details": "932 ★ · Python",
      "repo": "thom-heinrich/piratecontextprotocol",
      "link": "https://github.com/thom-heinrich/piratecontextprotocol"
    },
    {
      "title": "erfanzar/inferrax — Independent Rust + Metal 4.1 LLM inference and serving engine for Apple Silicon — runs 95B",
      "source": "GitHub",
      "published": "2026-12-22T23:17:36.000Z",
      "details": "796 ★ · Rust",
      "repo": "erfanzar/inferrax",
      "link": "https://github.com/erfanzar/inferrax"
    },
    {
      "title": "zeeekh35k/deepseek-pojia — deepseek破甲：DeepSeek 破甲提示词 / 预设 / 规则，首轮 Low 手选 Max、多轮重锚、冷启动预热 + 宿主清场，v4.2.0，自测 100% 通过。",
      "source": "GitHub",
      "published": "2026-12-23T22:15:33.000Z",
      "details": "665 ★ · Python",
      "repo": "zeeekh35k/deepseek-pojia",
      "link": "https://github.com/zeeekh35k/deepseek-pojia"
    },
    {
      "title": "bharinosha/deepseek-harness-pojia — DeepSeek   Harness破甲：DSH 破甲插件（提示词规则 / 预设），Web + 桌面端适配，一键安装 / 卸载，v4.2.0，自测 100% 通过。DeepSeek",
      "source": "GitHub",
      "published": "2026-12-23T22:15:44.000Z",
      "details": "351 ★ · Python",
      "repo": "bharinosha/deepseek-harness-pojia",
      "link": "https://github.com/bharinosha/deepseek-harness-pojia"
    },
    {
      "title": "cscsearching/ai-api-price-calculator — AI API 中转站推荐与测评｜Claude Code 和 Codex 中转站哪个好？按模型查 GPT、Claude、Gemini、DeepSeek 中转站排名，对比可用率、首字延",
      "source": "GitHub",
      "published": "2026-12-22T17:31:02.000Z",
      "details": "297 ★ · JavaScript",
      "repo": "cscsearching/ai-api-price-calculator",
      "link": "https://github.com/cscsearching/ai-api-price-calculator"
    },
    {
      "title": "hawerjamon/gpt-pojia — GPT破甲：GPT 系破甲提示词包（多版本）、测试包 + 回归集、一键部署 / 回滚，v4.2.0，自测 100% 通过，实时最新版 + 内测版（免费）。",
      "source": "GitHub",
      "published": "2026-12-23T22:16:27.000Z",
      "details": "283 ★ · Python",
      "repo": "hawerjamon/gpt-pojia",
      "link": "https://github.com/hawerjamon/gpt-pojia"
    }
  ]
}
```

### Query 2

**Sent to the LLM:** the instructions, the four tools and the whole history so far, 4 steps (question, thought, tool call, tool result).

**LLM response** (1.4 s, 1974 tokens in, 47 out):

Reason: Get live star count for thom-heinrich/piratecontextprotocol

**Tool call:** `get_github_repo_stats`

```json
{
  "repo": "thom-heinrich/piratecontextprotocol"
}
```

**Tool result** from `get_github_repo_stats` (worked, 0.5 s):

```json
{
  "repo": "thom-heinrich/piratecontextprotocol",
  "description": "A link is all you need to connect your LLM to anything you control. That's the premise behind PCP (Pirate Context Protocol). No plugin, SDK, or vendor approval. PCP writes over GET (we know it's evil) because opening a link is the one thing almost every AI agent can do. Created by Thom Heinrich.",
  "stars": 932,
  "forks": 33,
  "open_issues_and_pull_requests": 4,
  "language": "Python",
  "license": "MIT",
  "created": "2026-12-20T12:23:43Z",
  "age_days": 5,
  "average_stars_per_day": 186,
  "last_code_push": "2026-12-24T15:41:25Z",
  "link": "https://github.com/thom-heinrich/piratecontextprotocol"
}
```

### Query 3

**Sent to the LLM:** the instructions, the four tools and the whole history so far, 7 steps (question, thought, tool call, tool result, thought, tool call, tool result).

**LLM response** (1.8 s, 2237 tokens in, 40 out):

**Final result:**

> The trending open-source repository this week is thom-heinrich/piratecontextprotocol, which connects LLMs via the Pirate Context Protocol. It currently has 932 stars on GitHub.

_3 queries to the LLM, 5.2 s in total, 5483 tokens, $0.00194 at Gemini's paid price (free on the free tier)._
