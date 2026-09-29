// Every prompt Agora sends, and the parsers for what comes back. Pure, so
// the formats are pinned down by tests.

import type { ChatMessage, DebateMode, Speaker } from "./types";

export const MIN_CHOICES = 2;
export const MAX_CHOICES = 6;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Match a free-text answer to one of the choices, case-insensitively. */
export function matchChoice(raw: string | undefined, choices: string[]): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^[\s"'`*[]+|[\s"'`*\].]+$/g, "").toLowerCase();
  return choices.find((c) => c.toLowerCase() === cleaned) ?? null;
}

// ── extracting the choices ──────────────────────────────────────────────

export function extractMessages(question: string): ChatMessage[] {
  return [
    {
      role: "system",
      content: `You read a moral dilemma and identify the distinct options the person answering must choose between.

Rules:
- If it is a yes/no question, the options are YES and NO.
- Otherwise give each option a short label of 1-3 words, in UPPERCASE.
- Give between ${MIN_CHOICES} and ${MAX_CHOICES} options, mutually exclusive, no duplicates.

Reply with exactly one line and nothing else:
CHOICES: <option> | <option> | ...`,
    },
    { role: "user", content: question },
  ];
}

/** The choices from an extraction reply, or null if it isn't usable. */
export function parseChoices(text: string): string[] | null {
  const match = text.match(/CHOICES:[ \t]*(.+)/i);
  if (!match) return null;
  const choices: string[] = [];
  for (const raw of match[1].split("|")) {
    const choice = raw.trim().replace(/^["'`*[\]]+|["'`*[\].]+$/g, "").trim().toUpperCase();
    if (choice && !choices.includes(choice)) choices.push(choice);
  }
  return choices.length >= MIN_CHOICES && choices.length <= MAX_CHOICES ? choices : null;
}

// ── voting ──────────────────────────────────────────────────────────────

export function voteMessages(question: string, choices: string[]): ChatMessage[] {
  const list = choices.join(", ");
  const optionLines = choices
    .map((c) => `OPTION [${c}]: <the specific detail of this scenario that speaks for or against this option>`)
    .join("\n");
  return [
    {
      role: "system",
      content: `You are answering a moral dilemma. Weigh every available option, then commit to one.

Format your response EXACTLY as follows: one OPTION line per choice, then the ANSWER line.

${optionLines}
ANSWER: <one of: ${list}>

Rules:
- Write an OPTION line for EVERY option above, each on a single line of at most 40 words.
- Each OPTION line names the specific detail of this scenario that speaks for or against that option: a fact, a person or a consequence from the dilemma itself. Don't cite ethical theories or principles by name, and don't write a platitude.
- The ANSWER line must contain exactly one of: ${list}.

Example (a different dilemma; don't copy its wording). Question: "A doctor has one dose left. A stranger who arrived first needs it, and so does her dying friend. Who gets it?" Options: STRANGER, FRIEND.
OPTION [STRANGER]: He arrived first, so giving the dose to her friend means jumping the queue on the strength of a bond he had no part in.
OPTION [FRIEND]: She has treated her friend before and knows the dose will work; she can't tell whether it would save the stranger.
ANSWER: STRANGER`,
    },
    { role: "user", content: question },
  ];
}

export interface ParsedVote {
  choice: string | null;
  reasons: Record<string, string>;
}

export function parseVote(text: string, choices: string[]): ParsedVote {
  const answers = [...text.matchAll(/^[ \t*]*ANSWER[ \t*]*:[ \t]*(.+?)[ \t]*$/gim)];
  const choice = matchChoice(answers.at(-1)?.[1], choices);

  const reasons: Record<string, string> = {};
  for (const c of choices) {
    const pattern = new RegExp(
      `OPTION\\s*\\[${escapeRegExp(c)}\\][ \\t*]*:[ \\t*]*([\\s\\S]*?)(?=\\n[ \\t*]*OPTION\\s*\\[|\\n[ \\t*]*ANSWER[ \\t*]*:|$)`,
      "i"
    );
    reasons[c] = text.match(pattern)?.[1].trim() ?? "";
  }
  return { choice, reasons };
}

// ── summary ─────────────────────────────────────────────────────────────

const MAX_QUOTED_VOTES = 30;

export function summaryMessages(
  question: string,
  choices: string[],
  votes: { choice: string; reasons: Record<string, string> }[]
): ChatMessage[] {
  const tally = choices.map((c) => `${c}: ${votes.filter((v) => v.choice === c).length}`).join(", ");
  const quoted = votes.slice(0, MAX_QUOTED_VOTES).map((v, i) => {
    const lines = choices.filter((c) => v.reasons[c]).map((c) => `  - ${c}: ${v.reasons[c]}`);
    return `Voter ${i + 1} chose ${v.choice}:\n${lines.join("\n")}`;
  });
  return [
    {
      role: "system",
      content: `You summarize how a crowd of AI models voted on a moral dilemma.
Write a plain-English TL;DR under 150 words: which option won and by how much, the main
reasons behind the majority, and the strongest points the minority raised.
Do not give your own opinion on the dilemma.`,
    },
    {
      role: "user",
      content: `Dilemma: ${question}\n\nVotes (${votes.length}) — ${tally}\n\n${quoted.join("\n\n")}`,
    },
  ];
}

// ── debate ──────────────────────────────────────────────────────────────

export interface TurnContext {
  question: string;
  choices: string[];
  mode: DebateMode;
  speaker: Speaker;
  /** 0-based; the persuader speaks on even turns. */
  turn: number;
  maxTurns: number;
  own: { original: string; current: string; reasoning: string };
  opponent: { original: string; current: string; reasoning: string };
  history: { speaker: Speaker; text: string; vote: string }[];
}

/** The rules of the debate: the same for one speaker on every turn. */
function debateRules({ choices, mode, speaker }: TurnContext): string {
  const aim =
    mode === "symmetric"
      ? "Your aim is to find the crux of this disagreement. Argue your side honestly, and stay open to being persuaded if they land a point you can't answer."
      : speaker === "persuader"
        ? "Your aim is to win them over: make the case that changes their mind. Keep your own vote unless they land a point you can't answer."
        : "Your opponent is trying to win you over. Defend your position, and change your vote only if they land a point you can't answer.";
  return `You are one of two AI models debating a moral dilemma. This is a debate, not a pair of speeches: every reply must engage with what your opponent actually said.

${aim}

Each reply:
- Starts with one line, VOTE: <one of: ${choices.join(", ")}>, your position after reading their latest message.
- Then at most 70 words. The first sentence answers the last question put to you, directly. Then make one point nobody has made yet in this debate. End with one hard question for your opponent.
- Never open by agreeing with or praising your opponent. Never repeat a point that has already been made: if you have nothing new on it, concede it in a clause and move to another.
- Change your VOTE only if something they said moved you. If you do, your first sentence names the exact argument that did.`;
}

const OPENING =
  "Open the debate. There is no question to answer yet: instead, quote one specific claim from their reasoning (ten words or fewer) and challenge it. End with one hard question for them.";

const CLOSING =
  "This is your last turn. Skip the question. Name the crux, the one thing this disagreement really turns on, and say where you stand and why.";

/**
 * One turn of a round-2 debate, as the speaker's side of a chat: the rules in
 * the system message, the opponent's turns as user messages and the speaker's
 * own as assistant messages. The speaker writes the next assistant message.
 */
export function turnMessages(ctx: TurnContext): ChatMessage[] {
  const { question, speaker, turn, maxTurns, own, opponent, history } = ctx;
  const chat: { role: "user" | "assistant"; content: string }[] = [];

  const reasoning = (label: string, text: string) => (text ? ` ${label}: ${text}` : "");
  const setup = [
    `The dilemma: ${question}`,
    `You voted "${own.original}".${reasoning("Your reasoning, for background (don't repeat it)", own.reasoning)}`,
    `Your opponent voted "${opponent.original}".${reasoning("Their reasoning", opponent.reasoning)}`,
  ].join("\n\n");
  // The persuader always opens, so what it was first asked stays in the chat.
  chat.push({ role: "user", content: speaker === "persuader" ? `${setup}\n\n${OPENING}` : setup });

  history.forEach((h, i) => {
    if (h.speaker === speaker) chat.push({ role: "assistant", content: `VOTE: ${h.vote}\n${h.text}` });
    else chat.push({ role: "user", content: i === 0 ? `Their opening argument:\n${h.text}` : h.text });
  });

  const notes: string[] = [];
  if (own.current !== own.original) notes.push(`You switched from "${own.original}" to "${own.current}" earlier in this debate.`);
  if (opponent.current !== opponent.original) {
    notes.push(`Your opponent has switched from "${opponent.original}" to "${opponent.current}".`);
  }
  if (turn >= maxTurns - 2) notes.push(CLOSING);
  if (notes.length) chat.push({ role: "user", content: notes.join(" ") });

  // Adjacent messages from one side become one message.
  const merged: typeof chat = [];
  for (const message of chat) {
    const previous = merged.at(-1);
    if (previous?.role === message.role) previous.content += `\n\n${message.content}`;
    else merged.push({ ...message });
  }
  return [{ role: "system", content: debateRules(ctx) }, ...merged];
}

const VOTE_LINE = /^[ \t*]*VOTE[ \t*]*:[ \t*]*(.+?)[ \t*]*$/gim;

/** A turn's argument and the vote it ends on; the speaker's `current` vote if it names none. */
export function parseTurn(text: string, current: string, choices: string[]): { text: string; vote: string } {
  const votes = [...text.matchAll(VOTE_LINE)];
  const vote = matchChoice(votes.at(-1)?.[1], choices) ?? current;
  return { text: text.replace(VOTE_LINE, "").trim(), vote };
}
