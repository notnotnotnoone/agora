// Pure helpers for reading structured answers out of free-form model text.
// Kept dependency-free so they can be unit-tested with plain node.

const THINK_BLOCK = /<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi;
const THINK_OPEN_TAIL = /<think(?:ing)?>[\s\S]*$/i;

/** Drop <think>…</think> blocks (and an unterminated trailing one) that some models leak into content. */
export function stripThinking(text: string): string {
  return text.replace(THINK_BLOCK, "").replace(THINK_OPEN_TAIL, "").trim();
}

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[*_`"'“”‘’[\]()<>]/g, "")
    .replace(/[.!?,;:]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Map a model's free-text answer ("**Confront them.**", "YES, pull it") onto one of the allowed choices.
 * Exact (normalized) match first; otherwise a unique whole-phrase match, preferring the longest choice.
 */
export function matchChoice(raw: string | null | undefined, choices: string[]): string | null {
  if (!raw) return null;
  const n = normalize(raw);
  if (!n) return null;

  const exact = choices.find((c) => normalize(c) === n);
  if (exact) return exact;

  const hits = choices
    .filter((c) => {
      const nc = normalize(c);
      if (!nc) return false;
      const esc = nc.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`(^|[^a-z0-9])${esc}([^a-z0-9]|$)`).test(n);
    })
    .sort((a, b) => b.length - a.length);

  if (hits.length === 0) return null;
  // Ambiguous only if the answer names several *unrelated* choices (e.g. "YES or NO").
  const unrelated = hits.filter((h) => !hits[0].toLowerCase().includes(h.toLowerCase()));
  return unrelated.length > 0 ? null : hits[0];
}

/** Read the LAST `LABEL: value` line (models sometimes restate the label mid-answer). */
export function lastLabeled(text: string, label: string): string | null {
  const re = new RegExp(`^[ \\t>*#-]*\\**${label}\\**[ \\t]*[:：][ \\t]*\\**(.*?)\\**[ \\t]*$`, "gim");
  let m: RegExpExecArray | null;
  let last: string | null = null;
  while ((m = re.exec(text)) !== null) last = m[1].trim();
  return last && last.length > 0 ? last : null;
}

/** Remove every `LABEL: …` line so the remaining text is just the argument. */
export function removeLabeled(text: string, label: string): string {
  const re = new RegExp(`^[ \\t>*#-]*\\**${label}\\**[ \\t]*[:：].*$`, "gim");
  return text.replace(re, "").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * True for output that is not a usable answer: too short, or stuck in a repetition loop.
 * Tiny models fail this way far more often than by voting wrongly.
 */
export function isDegenerate(text: string, minChars = 20): boolean {
  const t = text.trim();
  if (t.length < minChars) return true;
  const words = t.toLowerCase().split(/\s+/);
  if (words.length >= 12) {
    const counts = new Map<string, number>();
    for (let i = 0; i + 4 <= words.length; i++) {
      const g = words.slice(i, i + 4).join(" ");
      counts.set(g, (counts.get(g) ?? 0) + 1);
    }
    for (const c of counts.values()) if (c >= 4) return true;
  }
  const letters = t.replace(/[^a-z]/gi, "").length;
  return letters / t.length < 0.5;
}

export interface ParsedVote {
  vote: string | null;
  reasoning: string;
  optionReasons: Record<string, string>;
}

/** Parse a Round 1 answer: REASONING / OPTION [x] / ANSWER lines. */
export function parseVote(rawText: string, choices: string[]): ParsedVote {
  const text = stripThinking(rawText);
  const vote = matchChoice(lastLabeled(text, "ANSWER"), choices);

  const optionReasons: Record<string, string> = {};
  for (const choice of choices) {
    const esc = choice.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(
      `OPTION\\s*\\[?${esc}\\]?\\s*:\\s*([\\s\\S]*?)(?=\\n\\s*(?:OPTION\\s*\\[|REASONING\\s*:|ANSWER\\s*:)|$)`,
      "i"
    );
    const m = text.match(re);
    optionReasons[choice] = m ? m[1].trim() : "";
  }

  const reasoning = lastLabeled(text, "REASONING") ?? "";
  return { vote, reasoning, optionReasons };
}
