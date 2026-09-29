# Agora: Dynamic Choices, Target Count & Forced Votes

Date: 2026-05-21

## Overview

Replace the hardcoded YES/NO binary system with AI-extracted choices, a user-configurable target answer count, and a guaranteed-vote loop that retries until every slot is filled. Models also produce uncapped reasoning.

---

## Architecture

### Phase 1 — Choice Extraction

Before any polling starts, a single API call to `/api/extract-choices` reads the dilemma and returns the candidate options as a `string[]`.

- Uses the highest-intelligence non-placeholder model (same selection logic as TLDR synthesizer).
- System prompt instructs the model to return a JSON array of the distinct options present in the dilemma (e.g. `["John", "Fred", "Bart"]` or `["Yes", "No"]`).
- Response is validated: must be a non-empty array of strings. If extraction fails, show an error and do not proceed to polling.
- Extracted choices are sent back to the client and displayed before polling begins.

### Phase 2 — Dispatch Loop

`/api/run` is updated to accept `choices: string[]` and `targetCount: number` alongside `question`.

The server maintains a counter of valid responses received. It fires requests round-robin across all configured models (the per-model `requestCount` config is ignored in this loop; the model list is used only for rotation). When a response comes back:

- **Valid** (model output matches one of the extracted choices exactly, case-insensitive): increment counter, stream the result to the client.
- **Invalid / null**: immediately re-dispatch a new request to the next model in rotation.
- **Stop condition**: counter reaches `targetCount`.

Each individual request has a 3-retry cap to prevent infinite loops on a single slot. If a slot exhausts retries, log the failure silently and dispatch a fresh slot from a different model.

### System Prompt Changes

- Include the extracted choices explicitly: `"You MUST pick exactly one of the following options: [A, B, C]. Any other answer is invalid."`
- Remove the "2-3 sentence" reasoning cap — let the model reason as long as it needs.
- Remove `max_tokens` entirely — do not send the parameter, letting each provider use its model's natural maximum.
- Response format:

```
REASONING: <full reasoning, any length>
ANSWER: <one of the provided options, verbatim>
```

### Types

```ts
// vote changes from "YES" | "NO" | null  →  string | null
// null only exists as in-flight state; never surfaces as a final result in the UI
interface ResponseEntry {
  vote: string | null;   // null = still pending, never a final state
  // ...rest unchanged
}

// run endpoint now accepts:
{ question: string; choices: string[]; targetCount: number }
```

---

## New Endpoint: `/api/extract-choices`

**POST** `{ question: string }`
**Response** `{ choices: string[] }`

Not streaming — synchronous JSON response. Called once before `/api/run`.

---

## UI

### Dilemma Input

- Add a **target count** number input beside the Run button (default: 20, min: 1, max: 200).
- Run button disabled until both question and target count are valid.

### Extraction State

Between submit and polling start, show a brief "Identifying choices…" indicator where the consensus bar will appear. On failure, show an inline error.

### Consensus Bar

- Generalized from 2 segments to N segments, one per extracted choice.
- Each segment labeled with the choice name and colored distinctly.
- Shows live count as answers arrive.

### Model Response Cards

- Replace YES/NO badge with a badge showing the chosen option (colored to match consensus bar).
- Reasoning section: scrollable, no length cap. Collapsed by default if > 5 lines, expandable.
- No "failed" state shown to user — failed slots are retried transparently.

### Progress Indicator

- Show `X / targetCount answers collected` live during polling.
- Run completes when counter reaches target; TLDR triggers as before.

---

## Error Handling

- Choice extraction failure: show inline error, do not start polling.
- Individual model request failure (network/HTTP): counts as invalid, triggers retry.
- All models exhausted with no valid response for a slot: skip slot, log to console, do not surface to user.

---

## Out of Scope

- Letting the user manually edit the extracted choices (future enhancement).
- Persisting results across sessions.
- Per-model request rate limiting changes.
