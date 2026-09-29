import { extractMessages, parseChoices, parseVote, summaryMessages, voteMessages } from "../prompts";
import type { Journey, Model, Phase, Retry, RunEvent } from "../types";
import { clientTag, FlexrouterError, type ChatFn, type ChatResult } from "./flexrouter";

/** Votes asked for at once. Each also asks a second model. */
const CONCURRENCY = 6;
/** How long a request waits for the one before it to name its model. */
const WAIT_FOR_MODEL_MS = 2500;
const RETRY_DELAY_CAP_MS = 15_000;

/**
 * How long a vote waits before asking again, given how many times in a row it
 * has failed: at once the first time, then half a second, doubling to a cap.
 * A vote never gives up, so this is what keeps a dead flexrouter from being
 * asked in a tight loop.
 */
const retryDelay = (failures: number) => (failures <= 1 ? 0 : Math.min(500 * 2 ** (failures - 2), RETRY_DELAY_CAP_MS));

export interface RunInput {
  question: string;
  votes: number;
  runId: string;
  /** For the votes. Reading the options and writing the summary use fixed ones. */
  temperature: number;
}

export interface RunDeps {
  chat: ChatFn;
  /** Reads a finished request's journey from flexrouter. */
  journey: (requestId: string) => Promise<Journey | null>;
  models: Model[];
  bucket: string;
  emit: (event: RunEvent) => void;
  signal: AbortSignal;
  waitForModelMs?: number;
  /** How long to wait before a vote's next try, given how many have failed in a row. */
  retryDelayMs?: (failures: number) => number;
}

const isExcluded = (err: unknown) => err instanceof FlexrouterError && /excluded/i.test(err.message);

const requestIdOf = (outcome: ChatResult | unknown) =>
  outcome instanceof FlexrouterError ? outcome.requestId : ((outcome as ChatResult | null)?.requestId ?? null);

/** One request for a vote, and what it has shown so far. */
interface Try {
  /** The vote it was sent for. Its answer may end up in another. */
  slot: number;
  /** The second response: only sent when a model is left over for it. */
  hedge: boolean;
  /** The model answering now; null between requests. */
  model: string | null;
  /** What that model has streamed. */
  text: string;
}

interface Slot {
  started: boolean;
  /** Has its vote, from one of its own tries or another's. */
  filled: boolean;
  /** The try whose stream the card shows. */
  lead: Try | null;
  /** The try that has to find this vote a model; the hedge only helps. */
  primary: Try | null;
  tries: Set<Try>;
  /** Settles once the slot is filled or the round ends. */
  done: Promise<void>;
  finish: () => void;
}

/**
 * Round 1. Extract the choices, then collect `votes` votes. Every call asks the
 * bucket and flexrouter picks the model and fails over; Agora only keeps the
 * list of models that have voted, which each vote excludes. Finally the bucket
 * writes the summary.
 *
 * Each vote sends two requests to different models, when there are models to
 * spare. Whichever answers first gives the vote. An answer is not tied to the
 * vote that asked for it: it fills its own vote if that is still empty, and
 * otherwise the first vote that is, so a slow second response replaces a
 * vote that is still loading. Answers that arrive once every vote is filled
 * are dropped. A vote that fails asks again, for as long as the run lasts.
 */
export async function runRound(input: RunInput, deps: RunDeps): Promise<void> {
  const { chat, models, bucket, emit, signal } = deps;
  const client = clientTag(input.runId);

  /** Names a finished request's phase for the log, and reads its journey. */
  async function settle(outcome: ChatResult | unknown, phase: Phase): Promise<Journey | null> {
    const id = requestIdOf(outcome);
    if (!id) return null;
    emit({ type: "request", id, phase });
    return deps.journey(id).catch(() => null);
  }

  emit({ type: "models", models });

  let choices: string[] | null;
  try {
    const result = await chat({ model: bucket, messages: extractMessages(input.question), temperature: 0, client, signal });
    await settle(result, "extract");
    choices = parseChoices(result.text);
  } catch (err) {
    await settle(err, "extract");
    throw err;
  }
  if (!choices) throw new Error("Couldn't work out the options in this dilemma. Try rewording it.");
  emit({ type: "choices", choices });

  const collected = await collectVotes(choices);
  if (signal.aborted || collected.length === 0) return;

  let writer: string | null = null;
  let started = false;
  try {
    const result = await chat({
      model: bucket,
      messages: summaryMessages(input.question, choices, collected),
      temperature: 0.3,
      client,
      signal,
      onModel: (model) => (writer = model),
      onToken: (token) => {
        if (!started) emit({ type: "summary_start", model: writer });
        started = true;
        emit({ type: "summary_token", token });
      },
    });
    await settle(result, "summary");
  } catch (err) {
    // The summary is a nice-to-have; the votes stand without it.
    if (!signal.aborted) await settle(err, "summary");
  }

  async function collectVotes(choices: string[]): Promise<{ choice: string; reasons: Record<string, string> }[]> {
    const messages = voteMessages(input.question, choices);
    const collected: { choice: string; reasons: Record<string, string> }[] = [];
    const retryAfter = deps.retryDelayMs ?? retryDelay;
    const waitMs = deps.waitForModelMs ?? WAIT_FOR_MODEL_MS;
    if (signal.aborted) return collected;

    // Ends the round: the user stopped it, or every vote has its answer.
    const round = new AbortController();
    const endRound = () => round.abort();
    signal.addEventListener("abort", endRound, { once: true });

    const slots: Slot[] = Array.from({ length: input.votes }, () => {
      let finish!: () => void;
      const done = new Promise<void>((resolve) => (finish = resolve));
      return { started: false, filled: false, lead: null, primary: null, tries: new Set<Try>(), done, finish };
    });
    round.signal.addEventListener("abort", () => slots.forEach((s) => s.finish()), { once: true });

    // Models that have started answering a vote, whether or not it counted.
    const used = new Set<string>();
    // Requests with a model answering now.
    const flying = new Set<Try>();
    const answeringNow = () => new Set([...flying].map((t) => t.model!));
    // Once every model has voted, a vote may use one again: first any that
    // isn't answering right now, then any at all. `used` only grows, so once
    // level 0 has run dry it stays dry.
    let minLevel = 0;
    const excludeAt = (level: number) => (level === 0 ? [...used] : level === 1 ? [...answeringNow()] : []);
    const blockedAt = (level: number, model: string) =>
      level === 0 ? used.has(model) : level === 1 ? answeringNow().has(model) : false;

    /** Whether a second response can take a model without a vote going short. */
    const spareModel = () =>
      models.length - used.size - slots.filter((s) => !s.filled && !(s.primary && flying.has(s.primary))).length > 0;

    // Requests start one at a time: each waits until the one before it has a
    // model, so it can exclude that model too. Once a model starts answering,
    // flexrouter can no longer fail over, so the model named is final. The wait
    // is capped, so a request stuck waiting for a model to cool down doesn't
    // hold up the rest; if two requests then land on one model, the later one
    // is stopped at its first token and asks again.
    let gate = Promise.resolve();

    /**
     * Waits for this request's turn to be sent. The returned function says the
     * request has a model, or is over, so the next one can go; if it never
     * does, the next goes once this one has been out for `waitMs`.
     */
    async function takeTurn(): Promise<() => void> {
      const previous = gate;
      let release!: () => void;
      gate = new Promise<void>((resolve) => (release = resolve));
      await previous;
      const timer = setTimeout(release, waitMs);
      return () => {
        clearTimeout(timer);
        release();
      };
    }

    const pause = (ms: number) =>
      ms <= 0 || round.signal.aborted
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            const wake = () => {
              clearTimeout(timer);
              round.signal.removeEventListener("abort", wake);
              resolve();
            };
            const timer = setTimeout(wake, ms);
            round.signal.addEventListener("abort", wake, { once: true });
          });

    /** Records a request that didn't give a vote, and moves the card to another response if there is one. */
    function retire(t: Try, retry: Retry) {
      const slot = slots[t.slot];
      if (slot.filled) return;
      emit({ type: "vote_retry", slot: t.slot, retry });
      if (slot.lead !== t) return;
      slot.lead = null;
      const next = [...slot.tries].find((other) => flying.has(other));
      if (!next) return;
      slot.lead = next;
      emit({ type: "vote_model", slot: t.slot, model: next.model! });
      if (next.text) emit({ type: "vote_token", slot: t.slot, token: next.text });
    }

    /** Asks for a vote for `slotIndex` until it gets an answer that can be used, or the round ends. */
    async function tryVote(slotIndex: number, hedge: boolean) {
      const home = slots[slotIndex];
      const me: Try = { slot: slotIndex, hedge, model: null, text: "" };
      home.tries.add(me);
      if (!hedge) home.primary = me;
      let failures = 0;
      let next = 0;
      try {
        while (!round.signal.aborted) {
          const named = await takeTurn();
          // An answer for another vote has filled this one, or there is no
          // model to spare for a second response: nothing to ask for.
          if (round.signal.aborted || home.filled || (hedge && !spareModel())) return named();

          const level = hedge ? 0 : Math.max(next, minLevel);
          next = 0;
          const request = new AbortController();
          const stop = () => request.abort();
          round.signal.addEventListener("abort", stop, { once: true });
          me.model = null;
          me.text = "";
          let duplicate = false;
          let outcome: ChatResult | unknown;
          try {
            outcome = await chat({
              model: bucket,
              messages,
              temperature: input.temperature,
              client,
              exclude: excludeAt(level),
              signal: request.signal,
              onModel: (model) => {
                named();
                if (blockedAt(level, model)) {
                  duplicate = true;
                  return request.abort();
                }
                me.model = model;
                used.add(model);
                flying.add(me);
                if (!home.filled && !home.lead) {
                  home.lead = me;
                  emit({ type: "vote_model", slot: slotIndex, model });
                }
              },
              onToken: (token) => {
                me.text += token;
                if (home.lead === me && !home.filled) emit({ type: "vote_token", slot: slotIndex, token });
              },
            });
          } catch (err) {
            outcome = err;
          } finally {
            named();
            flying.delete(me);
            round.signal.removeEventListener("abort", stop);
          }
          if (round.signal.aborted) return;
          if (duplicate) continue;

          const answering = me.model;
          const requestId = requestIdOf(outcome);
          const settled = settle(outcome, "vote");

          if (outcome instanceof Error) {
            // Every model has voted: a vote may reuse one, a second response may not.
            if (isExcluded(outcome) && !answering && level < 2) {
              if (hedge) return;
              if (level === 0) minLevel = 1;
              next = level + 1;
              continue;
            }
            const journey = await settled;
            if (signal.aborted) return;
            retire(me, { requestId, model: answering, reason: outcome.message, journey });
            await pause(retryAfter(++failures));
            continue;
          }

          const result = outcome as ChatResult;
          const { choice, reasons } = parseVote(result.text, choices);
          if (!choice) {
            const journey = await settled;
            if (signal.aborted) return;
            retire(me, { requestId, model: result.answeredBy, reason: "Answer wasn't one of the options", journey });
            await pause(retryAfter(++failures));
            continue;
          }

          // The vote that asked for it, or else the first that's still empty.
          const target = home.filled ? slots.findIndex((s) => !s.filled) : slotIndex;
          if (target < 0) {
            await settled;
            return;
          }
          const slot = slots[target];
          slot.filled = true;
          slot.finish();
          collected.push({ choice, reasons });
          if (slots.every((s) => s.filled)) endRound();

          const journey = await settled;
          if (signal.aborted) return;
          if (!slot.started) {
            slot.started = true;
            emit({ type: "vote_start", slot: target });
          }
          emit({
            type: "vote_done",
            slot: target,
            model: result.answeredBy ?? answering,
            choice,
            reasons,
            ms: result.ms,
            usage: result.usage,
            requestId,
            journey,
          });
          return;
        }
      } finally {
        home.tries.delete(me);
        if (home.lead === me) home.lead = null;
      }
    }

    let crash: unknown = null;
    const tries: Promise<void>[] = [];
    const launch = (slot: number, hedge: boolean) =>
      tries.push(
        tryVote(slot, hedge).catch((err) => {
          crash ??= err;
          endRound();
        })
      );

    /** Takes the next vote nobody has answered, asks two models for it, and waits for it to be filled. */
    const lane = async () => {
      for (;;) {
        const slot = slots.findIndex((s) => !s.started && !s.filled);
        if (slot < 0 || round.signal.aborted) return;
        slots[slot].started = true;
        emit({ type: "vote_start", slot });
        launch(slot, false);
        launch(slot, true);
        await slots[slot].done;
      }
    };

    try {
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, slots.length) }, lane));
      // Answers still on their way in are settled before the summary.
      await Promise.all(tries);
    } finally {
      signal.removeEventListener("abort", endRound);
      endRound();
    }
    if (crash) throw crash;
    return collected;
  }
}
