<div align="center">

# Agora

**Put one moral dilemma to every free-tier LLM you have at once — watch them vote, then make the dissenters debate.**

[![CI](https://github.com/notnotnotnoone/agora/actions/workflows/ci.yml/badge.svg)](https://github.com/notnotnotnoone/agora/actions/workflows/ci.yml)
![Node 20.9+](https://img.shields.io/badge/node-%E2%89%A520.9-339933?logo=nodedotjs&logoColor=white)
![TypeScript 5](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![Next.js 16](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

[How It Works](#how-it-works) · [What It Showcases](#what-it-showcases) · [Quickstart](#quickstart) · [Configuration](#configuration) · [Development](#development)

<br />

![Agora run showing consensus, per-vote failover chains, TL;DR, 5-turn debate, live routing, provider mix, and request log](./docs/screenshot.png)

<sub>A real run: 14 free-tier models across 3 providers through one local flexrouter — <strong>$0.00 spent</strong>.</sub>

</div>

---

**Agora** is a live Next.js showcase for [flexrouter](https://github.com/notnotnotnoone/flexrouter). It throws a single moral dilemma at your entire roster of free-tier models, streams their votes and reasoning in real time, and then pits minority voters against the majority in a multi-turn debate.

Agora holds **zero API keys** and has **no provider code** — everything routes through your local `flexrouter` instance.

---

## How It Works

Every run streams live to the browser over SSE and saves automatically to local history:

1. **Frame the dilemma** — A model extracts the voting options (`YES` / `NO`, or up to 6 distinct stances) through a `flexrouter` bucket.
2. **Poll the crowd** — Every vote hits the same bucket with an `X-Flexrouter-Exclude` header listing models that have already voted, ensuring one vote per model until the whole roster has weighed in.
   - **Hedged racing:** when spare models are available, each slot races two models at once; the slower response isn't wasted — it fills another pending vote.
   - **Self-healing retries:** timeouts, mid-stream drops, or invalid votes back off (up to 15s) and retry automatically until answered or stopped.
   - **Transparent failover:** every vote card prints its live trace (e.g. `✕ llama-3.1-8b → ● qwen-3-32b`) and a collapsible **Reasoning** drawer.
3. **Stream the verdict** — A live TL;DR synthesizes the crowd's split.
4. **Round 2: Debate** — Minority voters face off against majority voters for up to 5 turns, pinned to the exact models that cast those votes. Choose **Persuade** (majority tries to flip the dissenter) or **Symmetric** (either side can change its mind).

---

## What It Showcases

| Panel | Powered by `flexrouter` |
|---|---|
| **Routing** | Live model roster and status (`Ready`, cooling-down countdown, `Needs key`) from `/v1/models`. |
| **Votes** | Bucket routing + `X-Flexrouter-Exclude` for one-vote-per-model scheduling, plus per-card failover traces. |
| **Provider mix** | Free-tier pooling across Groq, Cerebras, Google AI Studio, OpenRouter, etc. — votes and tokens per provider. |
| **Spent** | Real-time spend tracking from `/api/status` (`$0.00` on free tiers). |
| **Requests** | Scoped request log via `GET /api/requests` (`X-Flexrouter-Client` tag). Click any row to inspect its full attempt journey via `GET /api/requests/{id}`. |

---

## Quickstart

Requires **Node 20.9+** and **Python 3.11+** (for `flexrouter`).

### 1. Start `flexrouter`

```bash
pip install git+https://github.com/notnotnotnoone/flexrouter.git
flexrouter doctor            # prints where config.yaml lives
flexrouter keys add groq     # repeat for each free-tier provider you want
flexrouter serve             # starts on http://localhost:4891
```

> [!TIP]
> Agora targets flexrouter's built-in `all` bucket, so the more free-tier models you add to `flexrouter`, the larger your voting crowd. See flexrouter's [Free-Tier Stacking](https://github.com/notnotnotnoone/flexrouter#free-tier-stacking) guide for a starter list.

### 2. Start Agora

```bash
git clone https://github.com/notnotnotnoone/agora.git
cd agora
npm install
npm run dev                  # opens on http://localhost:3000
```

---

## Configuration

All environment variables are optional — drop them in `.env.local` (see [`.env.example`](./.env.example)):

| Variable | Default | Description |
|---|---|---|
| `FLEXROUTER_URL` | `http://localhost:4891` | Base URL of your running `flexrouter` instance |
| `FLEXROUTER_TOKEN` | *(none)* | `flexrouter` `auth_token` or dashboard password, if enabled |
| `FLEXROUTER_BUCKET` | `all` | Bucket used for options, votes, and TL;DR |
| `FLEXROUTER_DASHBOARD_URL` | `FLEXROUTER_URL` | URL opened when linking out to the `flexrouter` dashboard |

---

## Development

```bash
npm run lint && npm run typecheck && npm test && npm run build
```

<details>
<summary><strong>Project structure & npm scripts</strong></summary>

```text
src/
├── app/
│   ├── api/run/route.ts          # Round 1 SSE stream: options → votes → TL;DR
│   ├── api/debate/route.ts       # Round 2 SSE stream: dissenters vs. majority
│   ├── api/flexrouter/route.ts   # Polled model roster & spend status
│   ├── api/requests/…            # Request log rows & per-request journeys
│   └── page.tsx, layout.tsx, globals.css
├── lib/
│   ├── server/flexrouter.ts      # Single boundary talking to flexrouter
│   ├── server/run.ts             # Vote scheduler & exclude-list rotation
│   ├── server/debate.ts          # Round 2 debate orchestration
│   ├── server/validate.ts        # Request body validation
│   ├── prompts.ts                # Prompts & response parsers
│   ├── arena.ts                  # Client state reducer over SSE events
│   └── sse.ts                    # Shared SSE encoder/decoder
├── hooks/                        # useArena, useFlexrouter, useRequestLog
└── components/                   # One file per UI panel
```

| Script | Purpose |
|---|---|
| `npm run dev` | Start Next.js dev server |
| `npm run lint` | Run ESLint |
| `npm run typecheck` | Run TypeScript type check |
| `npm test` | Run Vitest suite |
| `npm run build` | Production build (`npm start` to serve) |

</details>

---

## License

[MIT](./LICENSE) © 2026 notnotnotnoone
