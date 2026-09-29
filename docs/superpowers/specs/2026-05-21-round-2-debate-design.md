# Round 2 Debate Feature — Design Spec

**Date:** 2026-05-21  
**Project:** Agora (`C:\projects\ai-tech-demos\agora\`)

---

## Overview

After Round 1 concludes (all AI votes collected + TLDR synthesized), users can optionally launch a Round 2 where minority voters are each matched against a random majority voter for a structured 3-turn debate. The persuadee may change their vote based on the argument. The feature is toggleable and on by default.

---

## Pairing Logic (client-side)

1. Identify the **majority choice** — the choice with the most votes among all `ResponseEntry` objects with a non-null vote.
2. Every other choice is a minority. Collect all `ResponseEntry` objects whose vote is not the majority choice — these are the **persuadees**.
3. For each persuadee, randomly select one `ResponseEntry` from the majority voters — this is their **persuader**. Majority voters may be reused across multiple pairs.
4. Build a `DebatePair[]` array:

```ts
interface DebatePair {
  persuaderId: string;       // modelId
  persuaderVote: string;
  persuaderReasoning: string;
  persuadeeId: string;       // modelId
  persuadeeVote: string;
  persuadeeReasoning: string;
}
```

5. If Round 1 ends unanimously (only one choice received votes), the "Start Round 2" button is shown but disabled with tooltip "No minority votes to debate."

---

## API: `/api/debate` (POST)

**Request body:**
```ts
{
  question: string;
  choices: string[];
  pairs: DebatePair[];
}
```

**Behavior:**
- All pairs run concurrently.
- Within each pair: persuader LLM call runs first; once complete, persuadee LLM call runs with the persuader's full argument injected as context.
- Streams SSE events:

```ts
type DebateEvent =
  | { type: "pair_start";  pairIndex: number }
  | { type: "turn_token";  pairIndex: number; turn: "persuader" | "persuadee"; token: string }
  | { type: "turn_done";   pairIndex: number; turn: "persuader" | "persuadee"; text: string }
  | { type: "verdict";     pairIndex: number; finalVote: string; flipped: boolean }
  | { type: "all_done" }
```

**Temperature:** `0.9` for all debate calls (also raise Round 1 from `0.7` → `0.9`).

---

## Prompts

### Persuader system prompt
```
You argued for [CHOICE] on the following moral dilemma. Your opponent chose [OPPONENT_CHOICE].
Make your strongest case to change their mind. Be direct and use concrete reasoning. Keep it under 200 words.
You MUST format your response as:
ARGUMENT: <your persuasion, under 200 words>
```

### Persuadee system prompt
```
You originally chose [CHOICE] on the following moral dilemma, with this reasoning:
[ORIGINAL_REASONING]

Your opponent argues for [OPPONENT_CHOICE]:
[PERSUADER_ARGUMENT]

Respond to their argument honestly. Only change your vote if you find the argument genuinely compelling — don't flip just to be polite, but don't be stubborn either.
You MUST format your response EXACTLY as:
RESPONSE: <your reply to their argument>
ANSWER: <one of: [CHOICES]>
```

---

## UI

### Toggle
- A small labeled switch ("Round 2") placed inline next to the Run button in `DilemmaInput`.
- On by default. When off, the "Start Round 2" button never appears after Round 1.

### "Start Round 2" button
- Appears below the TLDR panel once `all_done` has been received from Round 1 and `tldrLoading` is false.
- Disabled (greyed + tooltip "No minority votes to debate") when Round 1 was unanimous.
- Hidden entirely when the Round 2 toggle is off.

### Transition
- Clicking "Start Round 2" triggers a CSS transition: Round 1 content fades/slides out, Round 2 view fades/slides in, full-viewport.
- Implemented via a `round2Active: boolean` state in `page.tsx` — when true, render `<Round2View>` instead of the normal layout.
- Round 1 state (responses, choices, TLDR) is preserved in memory — not cleared.

### Round 2 View (`Round2View` component)
- **Back arrow** (top-left) sets `round2Active = false`, returning to Round 1.
- **Header**: original question text (truncated).
- **Tab bar**: one tab per debate pair, labelled `"[persuadeeId short name] vs [persuaderId short name]"`. Active tab highlighted.
- **Debate panel** (active tab):
  - Vertical chat layout.
  - **Persuader bubble** (right-aligned, majority color): streams token by token.
  - **Persuadee bubble** (left-aligned, minority color): streams after persuader is done.
  - **Verdict badge**: appears after persuadee is done. "Held 🔒" or "Flipped ↺" with the new vote shown.
- All pairs stream concurrently — inactive tabs show a pulsing indicator while their debate is still in progress.

---

## New / Modified Files

| File | Change |
|------|--------|
| `src/lib/types.ts` | Add `DebatePair`, `DebateEvent` types |
| `src/app/api/debate/route.ts` | New SSE endpoint |
| `src/components/ui/round2-view.tsx` | New full-screen debate view |
| `src/components/ui/debate-panel.tsx` | Single pair chat layout |
| `src/app/page.tsx` | Toggle state, Round 2 button, view switch |
| `src/components/ui/dilemma-input.tsx` | Add Round 2 toggle |
| `src/app/api/run/route.ts` | Bump temperature 0.7 → 0.9 |

---

## Edge Cases

- **Unanimous Round 1**: button shown, disabled, tooltip explains why.
- **Toggle off**: "Start Round 2" button never renders.
- **Abort**: back button mid-stream aborts the `/api/debate` SSE connection via `AbortController`.
- **Single minority voter**: one pair, no tabs needed (tab bar hidden, just the panel).
- **Model reuse**: same modelId can appear as both persuader and persuadee in different pairs — that's fine.
