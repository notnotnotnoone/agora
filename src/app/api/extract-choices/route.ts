import { loadModels } from "@/lib/config-loader";
import { buildHeaders } from "@/lib/llm";
import { stripThinking } from "@/lib/parse";
import type { ModelConfig } from "@/lib/types";

export const dynamic = "force-dynamic";

const MAX_EXTRACTOR_ATTEMPTS = 4;

const SYSTEM_PROMPT = `Extract the distinct choices or options presented in this ethical dilemma. Return ONLY a valid JSON array of strings, with no other text. Example: ["Option A", "Option B", "Option C"]`;

async function extractWith(model: ModelConfig, question: string): Promise<{ choices?: string[]; error: string }> {
  let res: Response;
  try {
    res = await fetch(`${model.baseUrl}/chat/completions`, {
      method: "POST",
      headers: buildHeaders(model),
      body: JSON.stringify({
        model: model.modelName,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: question },
        ],
        temperature: 0.1,
      }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    return { error: e instanceof Error ? e.message : "network error" };
  }

  if (!res.ok) {
    const err = await res.text().catch(() => res.statusText);
    return { error: `${model.id}: HTTP ${res.status} ${err.slice(0, 160)}` };
  }

  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = stripThinking(data?.choices?.[0]?.message?.content ?? "");

  try {
    const match = text.match(/\[[\s\S]*?\]/);
    if (!match) throw new Error("No array found");
    const parsed = JSON.parse(match[0]) as unknown[];
    if (
      !Array.isArray(parsed) ||
      parsed.length === 0 ||
      !parsed.every((c) => typeof c === "string")
    ) {
      throw new Error("Invalid format");
    }
    return { choices: parsed as string[], error: "" };
  } catch {
    return { error: `${model.id}: could not parse choices from: ${text.slice(0, 200)}` };
  }
}

export async function POST(req: Request) {
  const { question } = (await req.json()) as { question: string };

  // Best models first, skipping placeholder keys. Fall through the pool: the top-ranked model may be
  // rate-limited, removed, or have a bad key, and that should not block the whole app.
  const candidates = loadModels()
    .filter((m) => !m.apiKey.startsWith("YOUR_"))
    .slice(0, 12);

  const errors: string[] = [];
  let attempts = 0;
  for (const model of candidates) {
    if (attempts++ >= MAX_EXTRACTOR_ATTEMPTS) break;
    const { choices, error } = await extractWith(model, question);
    if (choices) return Response.json({ choices });
    errors.push(error);
  }

  return Response.json({ error: `Could not extract choices. ${errors.join(" | ")}` }, { status: 502 });
}
