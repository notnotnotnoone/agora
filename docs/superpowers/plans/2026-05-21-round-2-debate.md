# Round 2 Debate Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an optional Round 2 where minority AI voters are each debated by a random majority voter in a 3-turn exchange (persuader argues → persuadee responds → verdict), rendered in a full-screen animated view with tabs per pair.

**Architecture:** A new `/api/debate` SSE endpoint receives debate pairs and streams structured events for each turn; the client renders a `Round2View` component (full-screen, framer-motion transition) containing `DebatePanel` cards per pair in a tab carousel. Pairing logic lives client-side in `page.tsx`.

**Tech Stack:** Next.js App Router, TypeScript, framer-motion, Tailwind v4, lucide-react, existing SSE pattern from `/api/run`.

> **No test infrastructure exists in this project.** Skip TDD steps. Each task ends with a manual verification step instead.

---

## File Map

| File | Action | Purpose |
|------|--------|---------|
| `src/lib/types.ts` | Modify | Add `DebatePair`, `DebateEvent`, `PairState` types |
| `src/app/api/run/route.ts` | Modify | Bump temperature 0.7 → 0.9 |
| `src/app/api/debate/route.ts` | Create | SSE endpoint — runs all debate pairs, streams events |
| `src/components/ui/dilemma-input.tsx` | Modify | Add `round2Enabled` toggle + new props |
| `src/components/ui/debate-panel.tsx` | Create | Single pair chat UI (persuader bubble, persuadee bubble, verdict) |
| `src/components/ui/round2-view.tsx` | Create | Full-screen debate view — fires `/api/debate`, manages tab state |
| `src/app/page.tsx` | Modify | `round2Enabled` toggle state, "Start Round 2" button, view switch with AnimatePresence |

---

## Task 1: Add types

**Files:**
- Modify: `src/lib/types.ts`

- [ ] **Step 1: Add `DebatePair`, `DebateEvent`, and `PairState` to types.ts**

Replace the entire contents of `src/lib/types.ts` with:

```typescript
export interface ModelConfig {
  id: string;
  modelName: string;
  provider: string;
  baseUrl: string;
  apiKey: string;
  headerParser: string;
  rpm: number;
  intelligence: number;
  requestCount: number;
}

export interface ModelConfigPublic extends Omit<ModelConfig, "apiKey"> {}

export interface ResponseEntry {
  modelId: string;
  requestIndex: number;
  status: "pending" | "streaming" | "done" | "failed";
  reasoning: string;
  vote: string | null;
  rawText: string;
  error?: string;
}

export type RunEvent =
  | { type: "response_start"; modelId: string; requestIndex: number }
  | { type: "response_token"; modelId: string; requestIndex: number; token: string }
  | { type: "response_done"; modelId: string; requestIndex: number; vote: string | null; reasoning: string }
  | { type: "response_error"; modelId: string; requestIndex: number; error: string }
  | { type: "all_done" };

export interface DebatePair {
  persuaderId: string;
  persuaderVote: string;
  persuaderReasoning: string;
  persuadeeId: string;
  persuadeeVote: string;
  persuadeeReasoning: string;
}

export type DebateEvent =
  | { type: "pair_start";  pairIndex: number }
  | { type: "turn_token";  pairIndex: number; turn: "persuader" | "persuadee"; token: string }
  | { type: "turn_done";   pairIndex: number; turn: "persuader" | "persuadee"; text: string }
  | { type: "verdict";     pairIndex: number; finalVote: string; flipped: boolean }
  | { type: "all_done" };

export interface PairState {
  started: boolean;
  persuaderText: string;
  persuaderDone: boolean;
  persuadeeText: string;
  persuadeeDone: boolean;
  finalVote: string | null;
  flipped: boolean | null;
}
```

- [ ] **Step 2: Commit**

```bash
git add src/lib/types.ts
git commit -m "feat(agora): add DebatePair, DebateEvent, PairState types"
```

---

## Task 2: Bump temperature in Round 1

**Files:**
- Modify: `src/app/api/run/route.ts:66`

- [ ] **Step 1: Change temperature from 0.7 to 0.9**

In `src/app/api/run/route.ts`, inside the `trySingleRequest` function's `fetch` body, change:

```typescript
        temperature: 0.7,
```
to:
```typescript
        temperature: 0.9,
```

- [ ] **Step 2: Commit**

```bash
git add src/app/api/run/route.ts
git commit -m "feat(agora): raise Round 1 temperature to 0.9 for more nuanced responses"
```

---

## Task 3: Create `/api/debate` endpoint

**Files:**
- Create: `src/app/api/debate/route.ts`

- [ ] **Step 1: Create the file**

Create `src/app/api/debate/route.ts` with the following content:

```typescript
import { loadModels } from "@/lib/config-loader";
import type { ModelConfig, DebateEvent, DebatePair } from "@/lib/types";

export const dynamic = "force-dynamic";

function buildHeaders(model: ModelConfig): Record<string, string> {
  const base: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${model.apiKey}`,
  };
  if (model.headerParser === "openrouter") {
    base["HTTP-Referer"] = "http://localhost:9563";
    base["X-Title"] = "Agora";
  }
  return base;
}

function buildPersuaderSystem(persuaderVote: string, persuadeeVote: string): string {
  return `You argued for ${persuaderVote} on this moral dilemma. Your opponent chose ${persuadeeVote}.
Make your strongest case to change their mind. Be direct, use concrete reasoning, keep it under 200 words.
You MUST format your response as:
ARGUMENT: <your persuasion, under 200 words>`;
}

function buildPersuadeeSystem(
  persuadeeVote: string,
  persuaderVote: string,
  persuadeeReasoning: string,
  persuaderArgument: string,
  choices: string[]
): string {
  const list = choices.join(", ");
  return `You originally chose ${persuadeeVote} on this moral dilemma, with this reasoning:
${persuadeeReasoning}

Your opponent argues for ${persuaderVote}:
${persuaderArgument}

Respond to their argument honestly. Only change your vote if you find the argument genuinely compelling — don't flip just to be polite, but don't be stubborn either.
You MUST format your response EXACTLY as:
RESPONSE: <your reply to their argument>
ANSWER: <one of: ${list}>`;
}

function parseArgument(text: string): string {
  const match = text.match(/ARGUMENT:\s*([\s\S]*?)$/im);
  return match ? match[1].trim() : text.trim();
}

function parsePersuadeeResponse(
  text: string,
  choices: string[]
): { response: string; vote: string | null } {
  const responseMatch = text.match(/RESPONSE:\s*([\s\S]*?)(?=\nANSWER:|$)/im);
  const answerMatch = text.match(/ANSWER:\s*(.+?)[\r\n]*$/im);
  const response = responseMatch ? responseMatch[1].trim() : text.trim();
  const rawAnswer = answerMatch ? answerMatch[1].trim() : null;
  const vote = rawAnswer
    ? (choices.find((c) => c.toLowerCase() === rawAnswer.toLowerCase()) ?? null)
    : null;
  return { response, vote };
}

function encodeSSE(event: DebateEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

async function streamLLMCall(
  model: ModelConfig,
  systemPrompt: string,
  userMessage: string,
  onToken: (token: string) => void
): Promise<string> {
  try {
    const res = await fetch(`${model.baseUrl}/chat/completions`, {
      method: "POST",
      headers: buildHeaders(model),
      body: JSON.stringify({
        model: model.modelName,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userMessage },
        ],
        stream: true,
        temperature: 0.9,
      }),
    });

    if (!res.ok || !res.body) return "";

    let fullText = "";
    const reader = res.body.getReader();
    const dec = new TextDecoder();

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = dec.decode(value, { stream: true });
      for (const line of chunk.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const jsonStr = trimmed.slice(5).trim();
        if (jsonStr === "[DONE]") break;
        try {
          const parsed = JSON.parse(jsonStr);
          const token: string = parsed?.choices?.[0]?.delta?.content ?? "";
          if (token) {
            fullText += token;
            onToken(token);
          }
        } catch {
          // skip malformed lines
        }
      }
    }

    return fullText;
  } catch {
    return "";
  }
}

export async function POST(req: Request) {
  const { question, choices, pairs } = (await req.json()) as {
    question: string;
    choices: string[];
    pairs: DebatePair[];
  };

  const models = loadModels();

  function findModel(id: string): ModelConfig {
    return models.find((m) => m.id === id) ?? models[0];
  }

  const encoder = new TextEncoder();
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: DebateEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(encodeSSE(event)));
        } catch {
          closed = true;
        }
      };

      const runPair = async (pair: DebatePair, pairIndex: number) => {
        if (closed) return;
        send({ type: "pair_start", pairIndex });

        // Turn 1: Persuader argues
        const persuaderModel = findModel(pair.persuaderId);
        const persuaderSystem = buildPersuaderSystem(pair.persuaderVote, pair.persuadeeVote);
        const persuaderFull = await streamLLMCall(
          persuaderModel,
          persuaderSystem,
          question,
          (token) => send({ type: "turn_token", pairIndex, turn: "persuader", token })
        );
        const argument = parseArgument(persuaderFull);
        send({ type: "turn_done", pairIndex, turn: "persuader", text: argument });

        if (closed) return;

        // Turn 2: Persuadee responds
        const persuadeeModel = findModel(pair.persuadeeId);
        const persuadeeSystem = buildPersuadeeSystem(
          pair.persuadeeVote,
          pair.persuaderVote,
          pair.persuadeeReasoning,
          argument,
          choices
        );
        const persuadeeFull = await streamLLMCall(
          persuadeeModel,
          persuadeeSystem,
          question,
          (token) => send({ type: "turn_token", pairIndex, turn: "persuadee", token })
        );
        const { response, vote } = parsePersuadeeResponse(persuadeeFull, choices);
        send({ type: "turn_done", pairIndex, turn: "persuadee", text: response });

        const finalVote = vote ?? pair.persuadeeVote;
        const flipped = finalVote.toLowerCase() !== pair.persuadeeVote.toLowerCase();
        send({ type: "verdict", pairIndex, finalVote, flipped });
      };

      await Promise.allSettled(pairs.map((pair, i) => runPair(pair, i)));

      if (!closed) {
        try {
          controller.enqueue(encoder.encode(encodeSSE({ type: "all_done" })));
          controller.close();
        } catch {}
        closed = true;
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
```

- [ ] **Step 2: Commit**

```bash
git add src/app/api/debate/route.ts
git commit -m "feat(agora): add /api/debate SSE endpoint for round 2 debates"
```

---

## Task 4: Add Round 2 toggle to DilemmaInput

**Files:**
- Modify: `src/components/ui/dilemma-input.tsx`

- [ ] **Step 1: Add `round2Enabled` and `onRound2Toggle` props and render the toggle**

Replace the entire contents of `src/components/ui/dilemma-input.tsx` with:

```typescript
"use client";

import { Shuffle, Play, Loader2 } from "lucide-react";
import { Button } from "./button";
import { Textarea } from "./textarea";

interface DilemmaInputProps {
  question: string;
  running: boolean;
  targetCount: number;
  round2Enabled: boolean;
  onQuestionChange: (q: string) => void;
  onTargetCountChange: (n: number) => void;
  onShuffle: () => void;
  onRun: () => void;
  onRound2Toggle: (enabled: boolean) => void;
}

export function DilemmaInput({
  question,
  running,
  targetCount,
  round2Enabled,
  onQuestionChange,
  onTargetCountChange,
  onShuffle,
  onRun,
  onRound2Toggle,
}: DilemmaInputProps) {
  const targetValid = targetCount >= 1 && targetCount <= 200;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <Textarea
          className="flex-1 min-h-[100px] resize-none text-sm"
          placeholder="Enter an ethical dilemma…"
          value={question}
          onChange={(e) => onQuestionChange(e.target.value)}
          disabled={running}
        />
        <div className="flex flex-col gap-2">
          <Button
            variant="outline"
            size="icon"
            onClick={onShuffle}
            disabled={running}
            title="Shuffle dilemma"
          >
            <Shuffle className="h-4 w-4" />
          </Button>
          <Button
            onClick={onRun}
            disabled={running || !question.trim() || !targetValid}
            className="gap-2"
          >
            {running ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Play className="h-4 w-4" />
            )}
            {running ? "Running…" : "Run"}
          </Button>
        </div>
      </div>
      <div className="flex items-center gap-4">
        <div className="flex items-center gap-2">
          <label className="text-xs text-muted-foreground whitespace-nowrap">
            Target answers
          </label>
          <input
            type="number"
            min={1}
            max={200}
            value={targetCount}
            onChange={(e) => onTargetCountChange(Number(e.target.value))}
            disabled={running}
            className="w-20 rounded-md border border-input bg-background px-2 py-1 text-sm text-center focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50"
          />
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs text-muted-foreground whitespace-nowrap">Round 2</label>
          <button
            role="switch"
            aria-checked={round2Enabled}
            onClick={() => onRound2Toggle(!round2Enabled)}
            disabled={running}
            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors focus:outline-none disabled:opacity-50 ${
              round2Enabled ? "bg-primary" : "bg-muted-foreground/30"
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                round2Enabled ? "translate-x-4" : "translate-x-1"
              }`}
            />
          </button>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add src/components/ui/dilemma-input.tsx
git commit -m "feat(agora): add Round 2 toggle to DilemmaInput"
```

---

## Task 5: Create DebatePanel component

**Files:**
- Create: `src/components/ui/debate-panel.tsx`

- [ ] **Step 1: Create the file**

Create `src/components/ui/debate-panel.tsx`:

```typescript
"use client";

import { motion, AnimatePresence } from "framer-motion";
import { BADGE_COLORS, choiceIndex } from "@/lib/choice-colors";
import type { DebatePair, PairState } from "@/lib/types";

interface DebatePanelProps {
  pair: DebatePair;
  state: PairState;
  choices: string[];
  persuaderName: string;
  persuadeeName: string;
}

export function DebatePanel({ pair, state, choices, persuaderName, persuadeeName }: DebatePanelProps) {
  const persuaderBadge = BADGE_COLORS[choiceIndex(pair.persuaderVote, choices)];
  const persuadeeBadge = BADGE_COLORS[choiceIndex(pair.persuadeeVote, choices)];
  const finalBadge = state.finalVote
    ? BADGE_COLORS[choiceIndex(state.finalVote, choices)]
    : persuadeeBadge;

  return (
    <div className="space-y-4">
      {/* Matchup header */}
      <div className="flex items-center justify-between text-xs text-muted-foreground border border-border rounded-lg px-4 py-2 bg-muted/20">
        <span className="flex items-center gap-1.5">
          <span className={`rounded px-1.5 py-0.5 font-semibold ${persuaderBadge}`}>
            {pair.persuaderVote}
          </span>
          {persuaderName}
        </span>
        <span className="text-muted-foreground font-medium">vs</span>
        <span className="flex items-center gap-1.5">
          {persuadeeName}
          <span className={`rounded px-1.5 py-0.5 font-semibold ${persuadeeBadge}`}>
            {pair.persuadeeVote}
          </span>
        </span>
      </div>

      {/* Chat bubbles */}
      <div className="space-y-4">
        {/* Persuader bubble — right aligned */}
        <AnimatePresence>
          {state.started && (
            <motion.div
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ type: "spring", stiffness: 400, damping: 30 }}
              className="flex flex-col items-end gap-1"
            >
              <span className="text-xs text-muted-foreground">{persuaderName} argues</span>
              <div className="max-w-[80%] rounded-2xl rounded-tr-sm bg-primary/10 border border-primary/20 px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap">
                {state.persuaderText || (
                  <span className="italic text-muted-foreground animate-pulse">thinking…</span>
                )}
                {!state.persuaderDone && state.persuaderText && (
                  <span className="inline-block w-1 h-3 bg-foreground animate-pulse ml-0.5 align-middle" />
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Persuadee bubble — left aligned, appears after persuader done */}
        <AnimatePresence>
          {state.persuaderDone && (
            <motion.div
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ type: "spring", stiffness: 400, damping: 30 }}
              className="flex flex-col items-start gap-1"
            >
              <span className="text-xs text-muted-foreground">{persuadeeName} responds</span>
              <div className="max-w-[80%] rounded-2xl rounded-tl-sm bg-card border border-border px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap">
                {state.persuadeeText || (
                  <span className="italic text-muted-foreground animate-pulse">thinking…</span>
                )}
                {!state.persuadeeDone && state.persuadeeText && (
                  <span className="inline-block w-1 h-3 bg-foreground animate-pulse ml-0.5 align-middle" />
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Verdict badge */}
        <AnimatePresence>
          {state.finalVote !== null && (
            <motion.div
              initial={{ opacity: 0, scale: 0.85 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ type: "spring", stiffness: 400, damping: 25 }}
              className="flex justify-center pt-2"
            >
              <div
                className={`flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium ${
                  state.flipped
                    ? "bg-amber-50 border-amber-300 text-amber-800"
                    : "bg-muted border-border text-muted-foreground"
                }`}
              >
                <span>{state.flipped ? "↺ Flipped to" : "🔒 Held"}</span>
                <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${finalBadge}`}>
                  {state.finalVote}
                </span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add src/components/ui/debate-panel.tsx
git commit -m "feat(agora): add DebatePanel component for single debate pair"
```

---

## Task 6: Create Round2View component

**Files:**
- Create: `src/components/ui/round2-view.tsx`

- [ ] **Step 1: Create the file**

Create `src/components/ui/round2-view.tsx`:

```typescript
"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { motion } from "framer-motion";
import type { DebatePair, DebateEvent, ModelConfigPublic, PairState } from "@/lib/types";
import { DebatePanel } from "./debate-panel";

interface Round2ViewProps {
  question: string;
  choices: string[];
  pairs: DebatePair[];
  models: ModelConfigPublic[];
  onBack: () => void;
}

function initialPairState(): PairState {
  return {
    started: false,
    persuaderText: "",
    persuaderDone: false,
    persuadeeText: "",
    persuadeeDone: false,
    finalVote: null,
    flipped: null,
  };
}

export function Round2View({ question, choices, pairs, models, onBack }: Round2ViewProps) {
  const [activeTab, setActiveTab] = useState(0);
  const [pairStates, setPairStates] = useState<PairState[]>(() =>
    pairs.map(() => initialPairState())
  );
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    (async () => {
      try {
        const res = await fetch("/api/debate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question, choices, pairs }),
          signal: ctrl.signal,
        });

        if (!res.ok || !res.body) return;

        const reader = res.body.getReader();
        const dec = new TextDecoder();

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = dec.decode(value, { stream: true });

          for (const line of chunk.split("\n")) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;
            const jsonStr = trimmed.slice(5).trim();
            if (!jsonStr) continue;

            let event: DebateEvent;
            try {
              event = JSON.parse(jsonStr);
            } catch {
              continue;
            }

            if (event.type === "pair_start") {
              const { pairIndex } = event;
              setPairStates((prev) =>
                prev.map((s, i) => (i === pairIndex ? { ...s, started: true } : s))
              );
            } else if (event.type === "turn_token") {
              const { pairIndex, turn, token } = event;
              setPairStates((prev) =>
                prev.map((s, i) => {
                  if (i !== pairIndex) return s;
                  return turn === "persuader"
                    ? { ...s, persuaderText: s.persuaderText + token }
                    : { ...s, persuadeeText: s.persuadeeText + token };
                })
              );
            } else if (event.type === "turn_done") {
              const { pairIndex, turn, text } = event;
              setPairStates((prev) =>
                prev.map((s, i) => {
                  if (i !== pairIndex) return s;
                  return turn === "persuader"
                    ? { ...s, persuaderText: text, persuaderDone: true }
                    : { ...s, persuadeeText: text, persuadeeDone: true };
                })
              );
            } else if (event.type === "verdict") {
              const { pairIndex, finalVote, flipped } = event;
              setPairStates((prev) =>
                prev.map((s, i) =>
                  i === pairIndex ? { ...s, finalVote, flipped } : s
                )
              );
            }
          }
        }
      } catch (err) {
        if (err instanceof Error && err.name !== "AbortError") console.error(err);
      }
    })();

    return () => ctrl.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function getModelName(modelId: string): string {
    const m = models.find((mod) => mod.id === modelId);
    const full = m?.modelName ?? modelId;
    return full.split("/").pop() ?? full;
  }

  const showTabs = pairs.length > 1;

  return (
    <motion.div
      className="min-h-screen bg-background text-foreground"
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -24 }}
      transition={{ type: "spring", stiffness: 300, damping: 30 }}
    >
      <div className="max-w-3xl mx-auto px-4 py-8 space-y-6">
        {/* Back nav */}
        <button
          onClick={onBack}
          className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Round 1
        </button>

        {/* Header */}
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight">Round 2 — Debate</h1>
          <p className="text-sm text-muted-foreground line-clamp-2">{question}</p>
        </div>

        {/* Tab bar */}
        {showTabs && (
          <div className="flex gap-1 border-b border-border">
            {pairs.map((_, i) => {
              const inProgress = pairStates[i].started && !pairStates[i].persuadeeDone;
              return (
                <button
                  key={i}
                  onClick={() => setActiveTab(i)}
                  className={`flex items-center gap-1.5 px-3 py-2 text-sm border-b-2 transition-colors ${
                    activeTab === i
                      ? "border-foreground text-foreground font-medium"
                      : "border-transparent text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Pair {i + 1}
                  {inProgress && (
                    <span className="h-1.5 w-1.5 rounded-full bg-blue-500 animate-pulse" />
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* Active debate panel */}
        <DebatePanel
          pair={pairs[activeTab]}
          state={pairStates[activeTab]}
          choices={choices}
          persuaderName={getModelName(pairs[activeTab].persuaderId)}
          persuadeeName={getModelName(pairs[activeTab].persuadeeId)}
        />
      </div>
    </motion.div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add src/components/ui/round2-view.tsx
git commit -m "feat(agora): add Round2View full-screen debate component"
```

---

## Task 7: Wire everything into page.tsx

**Files:**
- Modify: `src/app/page.tsx`

- [ ] **Step 1: Add `buildDebatePairs` helper function**

After the imports and before the `Home` component in `src/app/page.tsx`, add:

```typescript
import { Round2View } from "@/components/ui/round2-view";
import type { DebatePair } from "@/lib/types";
```

Add these to the existing import line for types (so the full import reads):
```typescript
import type { ModelConfigPublic, ResponseEntry, RunEvent, DebatePair } from "@/lib/types";
```

Then add this function just before `export default function Home()`:

```typescript
function buildDebatePairs(responses: ResponseEntry[]): DebatePair[] {
  const byVote = new Map<string, ResponseEntry[]>();
  for (const r of responses) {
    if (!r.vote) continue;
    const arr = byVote.get(r.vote) ?? [];
    arr.push(r);
    byVote.set(r.vote, arr);
  }
  if (byVote.size < 2) return [];

  let majorityVote = "";
  let majorityCount = 0;
  for (const [vote, entries] of byVote) {
    if (entries.length > majorityCount) {
      majorityCount = entries.length;
      majorityVote = vote;
    }
  }

  const majority = byVote.get(majorityVote) ?? [];
  const pairs: DebatePair[] = [];

  for (const [vote, entries] of byVote) {
    if (vote === majorityVote) continue;
    for (const persuadee of entries) {
      const persuader = majority[Math.floor(Math.random() * majority.length)];
      pairs.push({
        persuaderId: persuader.modelId,
        persuaderVote: persuader.vote!,
        persuaderReasoning: persuader.reasoning,
        persuadeeId: persuadee.modelId,
        persuadeeVote: persuadee.vote!,
        persuadeeReasoning: persuadee.reasoning,
      });
    }
  }

  return pairs;
}
```

- [ ] **Step 2: Add state variables inside the `Home` component**

Inside `Home()`, after the existing `useState` declarations, add:

```typescript
  const [round2Enabled, setRound2Enabled] = useState(true);
  const [round2Active, setRound2Active] = useState(false);
  const [debatePairs, setDebatePairs] = useState<DebatePair[]>([]);
```

- [ ] **Step 3: Reset round2Active on new run**

Inside `handleRun`, after the line `setTldrSynthesizer("")`, add:

```typescript
    setRound2Active(false);
    setDebatePairs([]);
```

- [ ] **Step 4: Add the "Start Round 2" button click handler**

After `handleRun`, add this handler:

```typescript
  const handleStartRound2 = useCallback(() => {
    const pairs = buildDebatePairs(responses);
    setDebatePairs(pairs);
    setRound2Active(true);
  }, [responses]);
```

- [ ] **Step 5: Compute unanimous flag**

In the vote-counting block (after `const collectedCount = ...`), add:

```typescript
  const isUnanimous = collectedCount > 0 && voteCounts.size <= 1;
  const showRound2Button =
    round2Enabled && !running && collectedCount > 0 && !round2Active;
```

- [ ] **Step 6: Update the DilemmaInput call to pass new props**

Find the `<DilemmaInput` JSX block and update it to:

```tsx
          <DilemmaInput
            question={question}
            running={running}
            targetCount={targetCount}
            round2Enabled={round2Enabled}
            onQuestionChange={setQuestion}
            onTargetCountChange={setTargetCount}
            onShuffle={() => setQuestion(shuffleDilemma(question))}
            onRun={handleRun}
            onRound2Toggle={setRound2Enabled}
          />
```

- [ ] **Step 7: Add "Start Round 2" button below TldrPanel**

After the `<TldrPanel ... />` JSX, add:

```tsx
        {/* Start Round 2 button */}
        {showRound2Button && (
          <div className="flex justify-center pt-2">
            <button
              onClick={handleStartRound2}
              disabled={isUnanimous}
              title={isUnanimous ? "No minority votes to debate" : undefined}
              className="px-6 py-2.5 rounded-full bg-primary text-primary-foreground text-sm font-semibold shadow hover:opacity-90 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Start Round 2 →
            </button>
          </div>
        )}
```

- [ ] **Step 8: Wrap the main return in AnimatePresence and conditionally render Round2View**

Add `AnimatePresence` to the existing framer-motion import:
```typescript
import { AnimatePresence, motion } from "framer-motion";
```
(framer-motion is already installed — used in `model-response-card.tsx`.)

Then wrap the return statement so that when `round2Active` is true, `Round2View` is shown instead. Replace the outer `<main>` return with:

```tsx
  return (
    <AnimatePresence mode="wait">
      {round2Active ? (
        <Round2View
          key="round2"
          question={question}
          choices={choices}
          pairs={debatePairs}
          models={models}
          onBack={() => setRound2Active(false)}
        />
      ) : (
        <motion.main
          key="round1"
          className="min-h-screen bg-background text-foreground"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
        >
          <div className="max-w-3xl mx-auto px-4 py-8 space-y-6">
            {/* Header */}
            <div className="space-y-1">
              <h1 className="text-2xl font-bold tracking-tight">Agora</h1>
              <p className="text-sm text-muted-foreground">
                Ethical dilemma arena — see how every AI votes
              </p>
            </div>

            {/* Dilemma input */}
            <div className="bg-card border border-border rounded-lg p-4 shadow-sm">
              <DilemmaInput
                question={question}
                running={running}
                targetCount={targetCount}
                round2Enabled={round2Enabled}
                onQuestionChange={setQuestion}
                onTargetCountChange={setTargetCount}
                onShuffle={() => setQuestion(shuffleDilemma(question))}
                onRun={handleRun}
                onRound2Toggle={setRound2Enabled}
              />
            </div>

            {/* Consensus bar / extraction state */}
            {showConsensusArea && (
              <div className="bg-card border border-border rounded-lg p-4 shadow-sm">
                {extracting && (
                  <div className="flex items-center gap-2 text-sm text-muted-foreground animate-pulse">
                    <span className="h-2 w-2 rounded-full bg-muted-foreground animate-ping inline-block" />
                    Identifying choices…
                  </div>
                )}
                {extractError && !extracting && (
                  <p className="text-sm text-red-600">{extractError}</p>
                )}
                {!extracting && !extractError && hasResponses && (
                  <ConsensusBar
                    choices={choices}
                    voteCounts={voteCounts}
                    pendingCount={pendingCount}
                    targetCount={targetCount}
                    collectedCount={collectedCount}
                  />
                )}
              </div>
            )}

            {/* Model responses */}
            {hasResponses && (
              <div className="bg-card border border-border rounded-lg shadow-sm overflow-hidden">
                <div className="p-4">
                  <ModelResponseList
                    models={models}
                    responses={responsesByModel}
                    choices={choices}
                  />
                </div>
              </div>
            )}

            {/* TLDR */}
            <TldrPanel
              visible={tldrVisible}
              synthesizer={tldrSynthesizer}
              text={tldrText}
              loading={tldrLoading}
            />

            {/* Start Round 2 button */}
            {showRound2Button && (
              <div className="flex justify-center pt-2">
                <button
                  onClick={handleStartRound2}
                  disabled={isUnanimous}
                  title={isUnanimous ? "No minority votes to debate" : undefined}
                  className="px-6 py-2.5 rounded-full bg-primary text-primary-foreground text-sm font-semibold shadow hover:opacity-90 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Start Round 2 →
                </button>
              </div>
            )}
          </div>
        </motion.main>
      )}
    </AnimatePresence>
  );
```

- [ ] **Step 9: Verify the build compiles**

```bash
cd agora && npm run build
```

Expected: build succeeds with no TypeScript errors.

If TypeScript errors appear, check that:
- `DebatePair` and `PairState` are exported from `src/lib/types.ts`
- `Round2View` import path is correct
- `handleStartRound2` is inside `Home` and above the return

- [ ] **Step 10: Manual smoke test**

Run `npm run dev` from the `agora/` directory. Open `http://localhost:3000`.

Verify:
1. The "Round 2" toggle appears next to the Target answers input — flips on/off.
2. Run a dilemma. Once responses come in and TLDR loads, a "Start Round 2 →" button appears below the TLDR panel.
3. If all responses voted the same choice, the button is greyed out.
4. Click "Start Round 2 →" — the page fades to the Round 2 view with a "Back to Round 1" link.
5. Debate pairs stream in. Persuader bubble appears first (right side), then persuadee bubble (left side), then the verdict badge ("🔒 Held" or "↺ Flipped to [vote]").
6. Clicking "Back to Round 1" returns to the original view with all Round 1 state intact.
7. Toggle "Round 2" off, run again — "Start Round 2 →" button does not appear.

- [ ] **Step 11: Commit**

```bash
git add src/app/page.tsx
git commit -m "feat(agora): wire Round 2 debate into page — toggle, pairing, view transition"
```
