import { describe, expect, it } from "vitest";
import type { Journey, Model, RunEvent } from "../types";
import { FlexrouterError, type ChatFn, type ChatRequest } from "./flexrouter";
import { runRound, type RunDeps } from "./run";

const model = (id: string, score = 50): Model => ({
  id,
  provider: id.split("/")[0],
  name: id.split("/")[1],
  score,
  vision: false,
});

const VOTE_YES = "OPTION [YES]: saves five.\nOPTION [NO]: no direct harm.\nANSWER: YES";

/** A model that is named, starts answering, then the stream breaks. */
interface Died {
  died: string;
}
const died = (message: string): Died => ({ died: message });

type Reply = string | FlexrouterError | Died;
/** A list is one reply per call to that model; the last one repeats. */
type Replies = Reply | Reply[];

const tick = () => new Promise((r) => setTimeout(r, 1));

/** Waits `ms`, but gives up the way an aborted request does. */
const nap = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(new DOMException("aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, ms);
    if (signal?.aborted) return abort();
    signal?.addEventListener("abort", abort, { once: true });
  });

/**
 * A stand-in for flexrouter. A bucket call goes to the first bucket model not
 * excluded, like a router whose top pick is always the same model, so votes
 * running at once would all land on it unless each excludes the others.
 * `votes` maps a model to its reply; an error is flexrouter giving up before
 * any model answered. `routing` delays the moment a model is named, like
 * flexrouter waiting for one to cool down. `latency` delays a model's answer
 * once it has been named, like a slow model.
 */
function fakeFlexrouter(
  bucket: string[],
  votes: Record<string, Replies> = {},
  summary: Reply = "Most said YES.",
  routing: Record<string, number> = {},
  latency: Record<string, number> = {}
) {
  const asked: ChatRequest[] = [];
  const stats = { aborted: 0, inFlight: 0, maxInFlight: 0 };
  let n = 0;
  const stopIfAborted = (req: ChatRequest) => {
    if (!req.signal?.aborted) return;
    stats.aborted++;
    throw new DOMException("aborted", "AbortError");
  };
  const replyOf = (model: string): Reply => {
    const r = votes[model];
    if (r === undefined) return VOTE_YES;
    if (!Array.isArray(r)) return r;
    return r.length > 1 ? r.shift()! : r[0];
  };
  const chat: ChatFn = async (req) => {
    asked.push(req);
    const id = `req_${++n}`;
    stats.maxInFlight = Math.max(stats.maxInFlight, ++stats.inFlight);
    try {
      return await answer(req, id);
    } finally {
      stats.inFlight--;
    }
  };
  const answer = async (req: ChatRequest, id: string) => {
    await tick();
    const system = req.messages[0].content;
    let reply: Reply;
    let answering: string | undefined;
    if (system.includes("CHOICES:")) reply = "CHOICES: YES | NO";
    else if (system.includes("OPTION [")) {
      answering = bucket.find((m) => !req.exclude?.includes(m));
      if (!answering) throw new FlexrouterError("Every model in bucket auto is excluded by the request", id);
      reply = replyOf(answering);
    } else reply = summary;
    answering ??= bucket[0];
    if (routing[answering]) await new Promise((r) => setTimeout(r, routing[answering]));
    if (reply instanceof FlexrouterError) throw new FlexrouterError(reply.message, id);
    req.onModel?.(answering);
    stopIfAborted(req);
    if (latency[answering]) {
      try {
        await nap(latency[answering], req.signal);
      } catch (err) {
        stats.aborted++;
        throw err;
      }
    }
    if (typeof reply === "object" && "died" in reply) {
      await tick();
      req.onToken?.("OPTION [YE");
      throw new FlexrouterError(reply.died, id);
    }
    for (const token of reply.match(/.{1,5}/gs) ?? []) {
      await tick();
      stopIfAborted(req);
      req.onToken?.(token);
    }
    return { text: reply, requestId: id, answeredBy: answering, usage: { in: 10, out: 5 }, ms: 3 };
  };
  const journey = async (id: string): Promise<Journey> => ({
    id,
    at: "",
    bucket: "auto",
    client: "agora-r1",
    ok: true,
    outcome: "ok",
    tokens_in: 10,
    tokens_out: 5,
    ms_total: 3,
    steps: [],
  });
  return { chat, journey, asked, stats };
}

async function run(
  fake: Pick<ReturnType<typeof fakeFlexrouter>, "chat" | "journey">,
  models: Model[],
  votes: number,
  signal?: AbortSignal,
  waitForModelMs?: number,
  temperature = 0.7,
  extra: Partial<RunDeps> = {}
) {
  const events: RunEvent[] = [];
  const deps: RunDeps = {
    chat: fake.chat,
    journey: fake.journey,
    models,
    bucket: "auto",
    emit: (e) => events.push(e),
    signal: signal ?? new AbortController().signal,
    waitForModelMs,
    retryDelayMs: () => 0,
    ...extra,
  };
  await runRound({ question: "Pull the lever?", votes, runId: "r1", temperature }, deps);
  return events;
}

const of = <T extends RunEvent["type"]>(events: RunEvent[], type: T) =>
  events.filter((e): e is Extract<RunEvent, { type: T }> => e.type === type);

const isVote = (r: ChatRequest) => r.messages[0].content.includes("OPTION [");

const ids = ["a/1", "a/2", "b/1", "b/2", "c/1"];
const models = ids.map((id) => model(id));
const some = (count: number) => ({ ids: ids.slice(0, count), models: models.slice(0, count) });

describe("runRound", () => {
  it("asks the bucket for everything, tagged with the run", async () => {
    const fake = fakeFlexrouter(ids);
    const events = await run(fake, models, 3);
    expect(fake.asked.every((r) => r.model === "auto")).toBe(true);
    expect(fake.asked.every((r) => r.client === "agora-r1")).toBe(true);
    expect(of(events, "choices")[0].choices).toEqual(["YES", "NO"]);
    expect(of(events, "vote_done")).toHaveLength(3);
  });

  it("casts the votes at the temperature asked for, but reads options and writes the summary at fixed ones", async () => {
    const fake = fakeFlexrouter(ids);
    await run(fake, models, 2, undefined, undefined, 1.2);
    const temperatures = fake.asked.map((r) => r.temperature);
    expect(temperatures[0]).toBe(0);
    expect(temperatures.at(-1)).toBe(0.3);
    const votes = temperatures.slice(1, -1);
    expect(votes.length).toBeGreaterThanOrEqual(2);
    expect(votes.every((t) => t === 1.2)).toBe(true);
  });

  it("never lets the same model vote twice while there are models left, though votes run at once", async () => {
    const fake = fakeFlexrouter(ids);
    const events = await run(fake, models, 5);
    const voters = of(events, "vote_model").map((e) => e.model);
    expect(voters.sort()).toEqual([...ids].sort());
    expect(of(events, "vote_done")).toHaveLength(5);
  });

  it("each vote excludes every model already voting or voted", async () => {
    const three = some(3);
    const fake = fakeFlexrouter(three.ids);
    await run(fake, three.models, 3);
    const votes = fake.asked.filter(isVote);
    expect(votes.map((r) => r.exclude)).toEqual([[], ["a/1"], ["a/1", "a/2"]]);
  });

  it("doesn't hold up the other votes while one waits for a model", async () => {
    const busy = new FlexrouterError("Tried every model in bucket 'auto' for about 30s without success");
    const fake = fakeFlexrouter(ids, { "a/1": [busy, VOTE_YES] }, "", { "a/1": 60 });
    await run(fake, models, 3, undefined, 5);
    expect(fake.stats.maxInFlight).toBeGreaterThan(1);
  });

  it("gives a request that's slow to get a model a full wait of its own before sending the next", async () => {
    const five = some(5);
    // No model is named for 300ms, so each request goes when the wait since
    // the one before it was sent runs out: 0, 40, 80, 120ms. Timed from when
    // they were queued, they'd all go at once after 40ms.
    const fake = fakeFlexrouter(five.ids, {}, "Most said YES.", { "a/1": 300, "a/2": 300, "a/3": 300, "a/4": 300, "b/1": 300 });
    const sent: number[] = [];
    const chat: ChatFn = (req) => {
      if (isVote(req)) sent.push(Date.now());
      return fake.chat(req);
    };
    await run({ ...fake, chat }, five.models, 2, undefined, 40);
    expect(sent.length).toBeGreaterThanOrEqual(4);
    expect(sent[3] - sent[0]).toBeGreaterThanOrEqual(100);
  });

  it("stops a vote that lands on a model already answering another, and asks again", async () => {
    const two = some(2);
    const fake = fakeFlexrouter(two.ids, {}, "Most said YES.", { "a/1": 30 });
    const events = await run(fake, two.models, 2, undefined, 5);
    expect(fake.stats.aborted).toBe(1);
    expect(of(events, "vote_model").map((e) => e.model)).toEqual(["a/1", "a/2"]);
    expect(of(events, "vote_done")).toHaveLength(2);
    expect(of(events, "vote_retry")).toHaveLength(0);
  });

  it("asks again when a model answers off-format, and that model doesn't get another turn", async () => {
    const fake = fakeFlexrouter(ids, { "a/1": "ANSWER: perhaps" });
    const events = await run(fake, models, 2);

    const [retry] = of(events, "vote_retry");
    expect(retry.retry).toMatchObject({ model: "a/1", reason: "Answer wasn't one of the options" });
    expect(retry.retry.journey?.id).toBe(retry.retry.requestId);
    expect(of(events, "vote_model").filter((e) => e.model === "a/1")).toHaveLength(1);
    expect(of(events, "vote_done")).toHaveLength(2);
  });

  it("keeps asking when flexrouter can't answer, and records every try with its journey", async () => {
    const busy = new FlexrouterError("Every model in auto is busy");
    const one = some(1);
    const fake = fakeFlexrouter(one.ids, { "a/1": [busy, busy, VOTE_YES] });
    const events = await run(fake, one.models, 1);

    const retries = of(events, "vote_retry");
    expect(retries).toHaveLength(2);
    expect(retries.map((e) => e.slot)).toEqual([0, 0]);
    for (const { retry } of retries) {
      expect(retry).toMatchObject({ model: null, reason: "Every model in auto is busy" });
      expect(retry.journey?.id).toBe(retry.requestId);
    }
    expect(of(events, "vote_done")).toHaveLength(1);
    expect(of(events, "summary_start")).toHaveLength(1);
  });

  it("keeps asking when a model dies mid-answer, and reuses it once no other model is left", async () => {
    const one = some(1);
    const fake = fakeFlexrouter(one.ids, { "a/1": [died("stream reset"), VOTE_YES] });
    const events = await run(fake, one.models, 1);

    const [retry] = of(events, "vote_retry");
    expect(retry.retry).toMatchObject({ model: "a/1", reason: "stream reset" });
    const [done] = of(events, "vote_done");
    expect(done).toMatchObject({ slot: 0, model: "a/1", choice: "YES" });
  });

  it("waits longer between tries while a vote keeps failing", async () => {
    const busy = new FlexrouterError("Every model in auto is busy");
    const one = some(1);
    const fake = fakeFlexrouter(one.ids, { "a/1": [busy, busy, busy, VOTE_YES] });
    const asked: number[] = [];
    await run(fake, one.models, 1, undefined, undefined, 0.7, {
      retryDelayMs: (failures) => {
        asked.push(failures);
        return 0;
      },
    });
    expect(asked).toEqual([1, 2, 3]);
  });

  it("stops trying when aborted, however long a vote has been failing", async () => {
    const ctrl = new AbortController();
    const fake = fakeFlexrouter(["a/1"], { "a/1": new FlexrouterError("Every model in auto is busy") });
    let votesAsked = 0;
    const chat: ChatFn = (req) => {
      if (isVote(req) && ++votesAsked === 3) ctrl.abort();
      return fake.chat(req);
    };
    const events = await run({ ...fake, chat }, some(1).models, 1, ctrl.signal);
    expect(votesAsked).toBe(3);
    expect(of(events, "vote_done")).toHaveLength(0);
    expect(of(events, "summary_start")).toHaveLength(0);
  });

  it("lets a model vote again once every model has voted", async () => {
    const two = some(2);
    const fake = fakeFlexrouter(two.ids);
    const events = await run(fake, two.models, 3);

    expect(of(events, "vote_done")).toHaveLength(3);
    expect(events.map((e) => e.type)).not.toContain("vote_failed");
    const voters = of(events, "vote_model").map((e) => e.model);
    expect(voters.sort()).toEqual(["a/1", "a/1", "a/2"]);
    expect(of(events, "vote_retry")).toHaveLength(0);
  });

  it("asks two models for every vote when there are models to spare", async () => {
    const five = some(5);
    const fake = fakeFlexrouter(five.ids);
    await run(fake, five.models, 2);
    const votes = fake.asked.filter(isVote);
    expect(votes).toHaveLength(4);
    // Four different models: each request leaves out the ones before it.
    expect(votes.map((r) => r.exclude?.length)).toEqual([0, 1, 2, 3]);
  });

  it("doesn't spend a model on a second response that another vote still needs", async () => {
    const three = some(3);
    const fake = fakeFlexrouter(three.ids);
    await run(fake, three.models, 3);
    expect(fake.asked.filter(isVote)).toHaveLength(3);
  });

  it("puts a slower response into a vote that's still loading", async () => {
    const four = ["a/1", "a/2", "a/3", "a/4"];
    // a/1 answers vote 0 at once; a/2, its second response, comes a while later
    // while vote 1's own two models are still thinking.
    const fake = fakeFlexrouter(four, {}, "Most said YES.", {}, { "a/2": 150, "a/3": 3000, "a/4": 3000 });
    const events = await run(fake, four.map((id) => model(id)), 2);

    expect(of(events, "vote_done").map((e) => [e.slot, e.model])).toEqual([
      [0, "a/1"],
      [1, "a/2"],
    ]);
    // The two models still thinking are dropped once every vote has an answer.
    expect(fake.stats.aborted).toBe(2);
    expect(of(events, "summary_start")).toHaveLength(1);
  });

  it("a response whose vote was filled elsewhere takes another empty vote if it does come", async () => {
    const six = ["a/1", "a/2", "a/3", "a/4", "a/5", "a/6"];
    // a/1 fills vote 0 and a/2 (its second response) fills vote 1, which leaves
    // vote 1's own a/3 to fill vote 2 when it arrives. The rest never do.
    const fake = fakeFlexrouter(
      six,
      {},
      "Most said YES.",
      {},
      { "a/2": 150, "a/3": 400, "a/4": 3000, "a/5": 3000, "a/6": 3000 }
    );
    const events = await run(fake, six.map((id) => model(id)), 3);

    expect(of(events, "vote_done").map((e) => [e.slot, e.model])).toEqual([
      [0, "a/1"],
      [1, "a/2"],
      [2, "a/3"],
    ]);
    expect(fake.stats.aborted).toBe(3);
  });

  it("drops a late response when every vote already has one", async () => {
    const three = some(3);
    const fake = fakeFlexrouter(three.ids, {}, "Most said YES.", {}, { "a/2": 3000 });
    const events = await run(fake, three.models, 1);

    expect(of(events, "vote_done")).toHaveLength(1);
    expect(of(events, "vote_done")[0]).toMatchObject({ slot: 0, model: "a/1" });
    expect(fake.stats.aborted).toBe(1);
  });

  it("says which model answered a vote that another vote asked for", async () => {
    const four = ["a/1", "a/2", "a/3", "a/4"];
    const fake = fakeFlexrouter(four, {}, "Most said YES.", {}, { "a/2": 150, "a/3": 3000, "a/4": 3000 });
    const events = await run(fake, four.map((id) => model(id)), 2);
    // Vote 1 never named a/2 while it was streaming; the vote itself says.
    expect(of(events, "vote_model").filter((e) => e.slot === 1).map((e) => e.model)).not.toContain("a/2");
    expect(of(events, "vote_done").find((e) => e.slot === 1)?.model).toBe("a/2");
  });

  it("streams only one of a vote's two responses", async () => {
    const four = some(4);
    const fake = fakeFlexrouter(four.ids, {}, "Most said YES.", {}, { "a/2": 60 });
    const events = await run(fake, four.models, 1);
    const streamed = of(events, "vote_token")
      .filter((e) => e.slot === 0)
      .map((e) => e.token)
      .join("");
    expect(streamed).toBe(VOTE_YES);
  });

  it("streams the summary from whichever model flexrouter picks", async () => {
    const fake = fakeFlexrouter(ids);
    const events = await run(fake, models, 2);
    expect(of(events, "summary_start")).toEqual([{ type: "summary_start", model: "a/1" }]);
    expect(of(events, "summary_token").map((e) => e.token).join("")).toBe("Most said YES.");
  });

  it("labels every request with the phase that sent it", async () => {
    const two = some(2);
    const fake = fakeFlexrouter(two.ids);
    const events = await run(fake, two.models, 2);
    expect(of(events, "request").map((e) => e.phase)).toEqual(["extract", "vote", "vote", "summary"]);
  });

  it("stops asking for votes once aborted", async () => {
    const ctrl = new AbortController();
    const fake = fakeFlexrouter(ids);
    // Stop as soon as the first vote has a model.
    const chat: ChatFn = (req) =>
      fake.chat({
        ...req,
        onModel: (m) => {
          req.onModel?.(m);
          if (isVote(req)) ctrl.abort();
        },
      });
    const events = await run({ ...fake, chat }, models, 5, ctrl.signal);
    expect(fake.asked.filter(isVote)).toHaveLength(1);
    expect(of(events, "summary_start")).toHaveLength(0);
  });

  it("fails the run when the options can't be extracted", async () => {
    const fake = fakeFlexrouter(ids);
    const chat: ChatFn = async () => ({ text: "no idea", requestId: null, answeredBy: null, usage: { in: 0, out: 0 }, ms: 1 });
    await expect(run({ ...fake, chat }, models, 2)).rejects.toThrow(/options/);
  });
});
