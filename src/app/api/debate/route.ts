import { loadModels } from "@/lib/config-loader";
import { encodeSSE, streamChat } from "@/lib/llm";
import { isDegenerate, lastLabeled, matchChoice, removeLabeled, stripThinking } from "@/lib/parse";
import { debateMessages, debateSystem, type HistoryEntry } from "@/lib/prompts";
import type { ModelConfig, DebateEvent, DebatePair } from "@/lib/types";

export const dynamic = "force-dynamic";

const MAX_TURNS = 5;
const MAX_PAIRS = 20;
const TINY_MODEL_INTELLIGENCE = 3;

function parseTurnResponse(
  rawText: string,
  fallbackVote: string,
  choices: string[]
): { text: string; vote: string } {
  const text = stripThinking(rawText);
  const vote = matchChoice(lastLabeled(text, "VOTE"), choices) ?? fallbackVote;
  return { text: removeLabeled(text, "VOTE"), vote };
}

function findModel(models: ModelConfig[], id: string): ModelConfig {
  return models.find((m) => m.id === id) ?? models[0];
}

export async function POST(req: Request) {
  const { question, choices, pairs: rawPairs, symmetricMode = false } = (await req.json()) as {
    question: string;
    choices: string[];
    pairs: DebatePair[];
    symmetricMode?: boolean;
  };

  const pairs = rawPairs.slice(0, MAX_PAIRS);
  const models = loadModels();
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

        const persuaderModel = findModel(models, pair.persuaderId);
        const persuadeeModel = findModel(models, pair.persuadeeId);

        let persuaderVote = pair.persuaderVote;
        let persuadeeVote = pair.persuadeeVote;
        const history: HistoryEntry[] = [];

        for (let turnIndex = 0; turnIndex < MAX_TURNS; turnIndex++) {
          if (closed) return;

          const isPersuaderTurn = turnIndex % 2 === 0;
          const speaker: "persuader" | "persuadee" = isPersuaderTurn ? "persuader" : "persuadee";
          const model = isPersuaderTurn ? persuaderModel : persuadeeModel;
          const currentVote = isPersuaderTurn ? persuaderVote : persuadeeVote;
          const originalVote = isPersuaderTurn ? pair.persuaderVote : pair.persuadeeVote;
          const opponentCurrentVote = isPersuaderTurn ? persuadeeVote : persuaderVote;
          const opponentOriginalVote = isPersuaderTurn ? pair.persuadeeVote : pair.persuaderVote;
          const originalReasoning = isPersuaderTurn ? pair.persuaderReasoning : pair.persuadeeReasoning;

          send({ type: "turn_start", pairIndex, turnIndex, speaker });

          const setup = {
            question,
            choices,
            speaker,
            turnIndex,
            maxTurns: MAX_TURNS,
            originalVote,
            currentVote,
            opponentOriginalVote,
            opponentCurrentVote,
            originalReasoning,
            symmetricMode,
            history,
          };
          const tiny = model.intelligence <= TINY_MODEL_INTELLIGENCE;

          // One retry for degenerate output (empty, repetition loops). Tokens only stream on the attempt
          // we keep, so the UI never shows a garbled first try followed by a different second one.
          let parsed: { text: string; vote: string } | null = null;
          for (let attempt = 0; attempt < 2 && !parsed; attempt++) {
            const result = await streamChat(
              model,
              [{ role: "system", content: debateSystem(setup) }, ...debateMessages(setup)],
              {
                temperature: tiny ? 0.5 : 0.75,
                maxTokens: tiny ? 250 : 1000,
                onToken: attempt === 0 ? (token) => send({ type: "turn_token", pairIndex, turnIndex, token }) : undefined,
              }
            );
            if (!result.ok) continue;
            const candidate = parseTurnResponse(result.text, currentVote, choices);
            if (!isDegenerate(candidate.text)) parsed = candidate;
          }

          // A speaker that cannot produce a usable turn ends the debate rather than injecting noise.
          if (!parsed) break;

          const { text, vote } = parsed;
          const flipped = vote.toLowerCase() !== originalVote.toLowerCase();

          if (isPersuaderTurn) persuaderVote = vote;
          else persuadeeVote = vote;

          history.push({ speaker, text, vote });
          send({ type: "turn_done", pairIndex, turnIndex, text, vote, flipped });

          if (persuaderVote.toLowerCase() === persuadeeVote.toLowerCase()) break;
        }

        const flippedPersuader = persuaderVote.toLowerCase() !== pair.persuaderVote.toLowerCase();
        const flippedPersuadee = persuadeeVote.toLowerCase() !== pair.persuadeeVote.toLowerCase();
        send({ type: "verdict", pairIndex, finalVotePersuader: persuaderVote, finalVotePersuadee: persuadeeVote, flippedPersuader, flippedPersuadee });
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
