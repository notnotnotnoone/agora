import type { ModelConfig } from "./types";

export function buildHeaders(model: ModelConfig): Record<string, string> {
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

export function encodeSSE(event: unknown): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface StreamOptions {
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  /** Called with visible text only (reasoning / <think> content is never forwarded). */
  onToken?: (token: string) => void;
}

export interface ChatResult {
  ok: boolean;
  text: string;
  error?: string;
}

const THINK_OPEN = "<think>";

/** Length of a trailing partial "<think>" opener that must be held back until we know what it is. */
function heldBack(raw: string): number {
  for (let n = Math.min(THINK_OPEN.length - 1, raw.length); n > 0; n--) {
    if (THINK_OPEN.startsWith(raw.slice(-n).toLowerCase())) return n;
  }
  return 0;
}

function visibleSoFar(raw: string): string {
  const closed = raw.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, "");
  const open = closed.search(/<think(?:ing)?>/i);
  const shown = open === -1 ? closed : closed.slice(0, open);
  return open === -1 ? shown.slice(0, shown.length - heldBack(shown)) : shown;
}

/**
 * Stream one chat completion. Handles SSE lines that are split across network chunks (the previous
 * per-route parsers dropped those lines, silently deleting words), and never surfaces reasoning tokens.
 */
export async function streamChat(
  model: ModelConfig,
  messages: ChatMessage[],
  opts: StreamOptions = {}
): Promise<ChatResult> {
  const { temperature = 0.8, maxTokens, timeoutMs = 60_000, onToken } = opts;
  let res: Response;
  try {
    res = await fetch(`${model.baseUrl}/chat/completions`, {
      method: "POST",
      headers: buildHeaders(model),
      body: JSON.stringify({
        model: model.modelName,
        messages,
        stream: true,
        temperature,
        ...(maxTokens ? { max_tokens: maxTokens } : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    return { ok: false, text: "", error: e instanceof Error ? e.message : "network error" };
  }

  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => "");
    return { ok: false, text: "", error: `HTTP ${res.status} ${detail.slice(0, 160)}` };
  }

  let raw = "";
  let emitted = 0;
  let buffer = "";
  const reader = res.body.getReader();
  const dec = new TextDecoder();

  const handleLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return;
    const json = trimmed.slice(5).trim();
    if (!json || json === "[DONE]") return;
    try {
      const token: string = JSON.parse(json)?.choices?.[0]?.delta?.content ?? "";
      if (!token) return;
      raw += token;
      if (onToken) {
        const visible = visibleSoFar(raw);
        if (visible.length > emitted) {
          onToken(visible.slice(emitted));
          emitted = visible.length;
        }
      }
    } catch {
      // non-JSON keep-alive or comment line
    }
  };

  try {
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
  } catch (e) {
    return { ok: false, text: raw, error: e instanceof Error ? e.message : "stream error" };
  }

  return { ok: true, text: raw };
}
