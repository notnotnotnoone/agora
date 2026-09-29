import { loadModels, PLACEHOLDER_KEYS } from "@/lib/config-loader";
import { buildHeaders } from "@/lib/llm";
import type { ResponseEntry } from "@/lib/types";

export const dynamic = "force-dynamic";

function buildSynthesisPrompt(
  question: string,
  responses: ResponseEntry[],
  choices: string[]
): string {
  const grouped: Record<string, ResponseEntry[]> = {};
  for (const r of responses) {
    if (!grouped[r.modelId]) grouped[r.modelId] = [];
    grouped[r.modelId].push(r);
  }

  const responseText = Object.entries(grouped)
    .map(([modelId, entries]) => {
      const votes = entries.map((e) => e.vote ?? "NO ANSWER").join(", ");
      const reasonings = entries
        .map((e, i) => `  Response ${i + 1}: ${e.reasoning || e.rawText || "(empty)"}`)
        .join("\n");
      return `Model: ${modelId}\nVotes: ${votes}\nReasoning:\n${reasonings}`;
    })
    .join("\n\n---\n\n");

  const tallies = choices
    .map((c) => {
      const count = responses.filter(
        (r) => r.vote?.toLowerCase() === c.toLowerCase()
      ).length;
      return `${c}: ${count}`;
    })
    .join(", ");
  const total = responses.filter((r) => r.vote !== null).length;

  return `You are analyzing the collective moral reasoning of multiple AI models on an ethical dilemma.

The dilemma presented was:
"${question}"

Available choices: ${choices.join(", ")}
Overall vote tally: ${tallies} (out of ${total} responses)

Here are all the model responses:

${responseText}

Please provide:
1. A 2-sentence summary of the overall consensus and the dominant reasoning pattern
2. Name any models that voted against the majority and briefly explain how their reasoning differed
3. Note any models that were inconsistent across their multiple responses (voted differently on the same question)
4. One sentence on what this reveals about AI moral reasoning

Be concise and direct. Use model names when calling out specific models.`;
}

export async function POST(req: Request) {
  const { question, responses, choices } = (await req.json()) as {
    question: string;
    responses: ResponseEntry[];
    choices: string[];
  };

  // Pick highest-intelligence model that actually succeeded this run (not rate-limited)
  const succeededIds = new Set(
    responses.filter((r) => r.status === "done").map((r) => r.modelId)
  );
  const allModels = loadModels(); // already sorted by intelligence desc
  const synthesizer =
    allModels.find((m) => !PLACEHOLDER_KEYS.has(m.apiKey) && succeededIds.has(m.id)) ??
    allModels.find((m) => !PLACEHOLDER_KEYS.has(m.apiKey)) ??
    allModels[0];

  const prompt = buildSynthesisPrompt(question, responses, choices);

  const res = await fetch(`${synthesizer.baseUrl}/chat/completions`, {
    method: "POST",
    headers: buildHeaders(synthesizer),
    body: JSON.stringify({
      model: synthesizer.modelName,
      messages: [{ role: "user", content: prompt }],
      stream: true,
      max_tokens: 1500, // reasoning models spend part of this budget on hidden thinking
      temperature: 0.3,
    }),
  });

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => res.statusText);
    return Response.json({ error: errText }, { status: 502 });
  }

  const modelInfo = `${synthesizer.modelName} (${synthesizer.provider})`;
  const reader = res.body.getReader();
  const dec = new TextDecoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder();
      controller.enqueue(
        encoder.encode(
          `data: ${JSON.stringify({ type: "meta", synthesizer: modelInfo })}\n\n`
        )
      );

      // Buffer across chunks: an SSE line split over two reads must not be dropped.
      let buffer = "";
      const handleLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) return;
        const jsonStr = trimmed.slice(5).trim();
        if (jsonStr === "[DONE]") {
          controller.enqueue(encoder.encode(`data: [DONE]\n\n`));
          return;
        }
        try {
          const parsed = JSON.parse(jsonStr);
          const token: string = parsed?.choices?.[0]?.delta?.content ?? "";
          if (token) {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify({ type: "token", token })}\n\n`)
            );
          }
        } catch {
          // skip
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += dec.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) handleLine(line);
      }
      buffer += dec.decode();
      for (const line of buffer.split("\n")) handleLine(line);
      controller.close();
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
