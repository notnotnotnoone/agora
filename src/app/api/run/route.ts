import { loadModels } from "@/lib/config-loader";
import { encodeSSE, streamChat } from "@/lib/llm";
import { isDegenerate, parseVote } from "@/lib/parse";
import { round1System } from "@/lib/prompts";
import type { ModelConfig, RunEvent } from "@/lib/types";

export const dynamic = "force-dynamic";

const TINY_MODEL_INTELLIGENCE = 3;
const RATE_LIMIT_COOLDOWN_MS = 30_000;

interface Ballot {
  vote: string;
  reasoning: string;
  optionReasons: Record<string, string>;
}

async function trySingleRequest(
  model: ModelConfig,
  question: string,
  choices: string[]
): Promise<{ ballot: Ballot | null; error?: string }> {
  const tiny = model.intelligence <= TINY_MODEL_INTELLIGENCE;
  const result = await streamChat(
    model,
    [
      { role: "system", content: round1System(choices) },
      { role: "user", content: question },
    ],
    {
      // Small models fall apart at high temperature; big ones need it for vote diversity.
      temperature: tiny ? 0.5 : 0.85,
      // Reasoning models spend max_tokens on hidden thinking too, so don't starve them.
      maxTokens: tiny ? 350 : 1200,
    }
  );
  if (!result.ok) return { ballot: null, error: result.error };

  const { vote, reasoning, optionReasons } = parseVote(result.text, choices);
  if (!vote) return { ballot: null, error: "no parsable ANSWER" };

  const why = reasoning || optionReasons[vote] || "";
  if (isDegenerate(why || result.text)) return { ballot: null, error: "degenerate output" };
  return { ballot: { vote, reasoning: why, optionReasons } };
}

export async function POST(req: Request) {
  const { question, choices, targetCount } = (await req.json()) as {
    question: string;
    choices: string[];
    targetCount: number;
  };

  const models = loadModels();
  const MAX_RETRIES = 3;
  const CONCURRENCY = Math.min(models.length, 5, targetCount);
  const MAX_TOTAL_ATTEMPTS = targetCount * MAX_RETRIES * 3;

  let validCount = 0;
  let modelRobin = 0;
  let slotSeq = 0;
  let totalAttempts = 0;
  let closed = false;

  // Models that will never work this run (bad key, removed model) or are rate-limited right now.
  const dead = new Set<string>();
  const cooldownUntil = new Map<string, number>();

  function nextModel(): ModelConfig | null {
    const now = Date.now();
    for (let i = 0; i < models.length; i++) {
      const m = models[modelRobin++ % models.length];
      if (dead.has(m.id)) continue;
      if ((cooldownUntil.get(m.id) ?? 0) > now) continue;
      return m;
    }
    return null;
  }

  function noteFailure(model: ModelConfig, error?: string) {
    const status = error?.match(/^HTTP (\d{3})/)?.[1];
    if (status === "401" || status === "403" || status === "404" || status === "400") {
      if (!dead.has(model.id)) console.error(`Agora: dropping ${model.id} for this run (${error})`);
      dead.add(model.id);
    } else if (status === "429") {
      cooldownUntil.set(model.id, Date.now() + RATE_LIMIT_COOLDOWN_MS);
    }
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: RunEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(encodeSSE(event)));
        } catch {
          closed = true;
        }
      };

      const finish = () => {
        if (closed) return;
        closed = true;
        try {
          controller.enqueue(encoder.encode(encodeSSE({ type: "all_done" })));
          controller.close();
        } catch {}
      };

      async function worker() {
        while (!closed) {
          if (totalAttempts >= MAX_TOTAL_ATTEMPTS) {
            console.error("Agora: exhausted global attempt budget");
            return;
          }

          const mySlot = slotSeq++;
          let succeeded = false;

          for (let retry = 0; retry < MAX_RETRIES; retry++) {
            if (closed) return;
            const model = nextModel();
            if (!model) {
              if (dead.size >= models.length) return; // nothing left that can answer
              await new Promise((r) => setTimeout(r, 1000)); // everything is cooling down
              retry--;
              totalAttempts++;
              if (totalAttempts >= MAX_TOTAL_ATTEMPTS) return;
              continue;
            }
            totalAttempts++;
            const { ballot, error } = await trySingleRequest(model, question, choices);

            if (ballot) {
              validCount++;
              send({ type: "response_start", modelId: model.id, requestIndex: mySlot });
              send({
                type: "response_done",
                modelId: model.id,
                requestIndex: mySlot,
                vote: ballot.vote,
                reasoning: ballot.reasoning,
                optionReasons: ballot.optionReasons,
              });
              if (validCount >= targetCount) finish();
              succeeded = true;
              break;
            }
            noteFailure(model, error);
          }

          if (!succeeded) {
            console.log(`Agora: slot ${mySlot} exhausted ${MAX_RETRIES} retries`);
          }
        }
      }

      const workers = Array.from({ length: CONCURRENCY }, () => worker());
      await Promise.allSettled(workers);
      finish();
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
