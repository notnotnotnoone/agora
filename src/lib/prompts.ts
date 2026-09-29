// Prompt builders. Pure functions, no runtime imports, so they can be exercised outside Next.

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface HistoryEntry {
  speaker: "persuader" | "persuadee";
  text: string;
  vote: string;
}

function shuffled<T>(items: T[], rand: () => number = Math.random): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ─── Round 1 ─────────────────────────────────────────────────────────────

/**
 * Option lines are shuffled per call: models have a strong first/last-option bias, and a fixed order
 * quietly tilts every vote the same way.
 */
export function round1System(choices: string[], rand?: () => number): string {
  const list = choices.join(", ");
  const optionLines = shuffled(choices, rand)
    .map((c) => `OPTION [${c}]: <one sentence: the strongest case for this option>`)
    .join("\n");

  return `You are one of many people asked to work through a moral dilemma. Give your own honest judgment.

Think about who is affected, what the specific details of this situation change, and what you could actually defend. The call may be close, and that is fine, but you must still make one.

Reply in exactly this format, with nothing before or after it:
${optionLines}
REASONING: <2-3 sentences: what decided it for you, in your own words>
ANSWER: <exactly one of: ${list}>`;
}

// ─── Round 2 ─────────────────────────────────────────────────────────────

export interface DebateTurnSetup {
  question: string;
  choices: string[];
  speaker: "persuader" | "persuadee";
  turnIndex: number;
  maxTurns: number;
  originalVote: string;
  currentVote: string;
  opponentOriginalVote: string;
  opponentCurrentVote: string;
  originalReasoning: string;
  symmetricMode: boolean;
  history: HistoryEntry[];
}

export function debateSystem(p: DebateTurnSetup): string {
  const list = p.choices.join(", ");
  const flipped = p.currentVote.toLowerCase() !== p.originalVote.toLowerCase();
  const opponentFlipped = p.opponentCurrentVote.toLowerCase() !== p.opponentOriginalVote.toLowerCase();

  const goal = p.symmetricMode
    ? "Work out what is actually right together. Take their arguments seriously. You gain nothing by being stubborn and nothing by caving."
    : "Make the best honest case for your position and try to move them, but only with arguments you actually believe.";

  const reasoning = p.originalReasoning ? `\nWhen you first answered, your reasoning was: "${p.originalReasoning}"` : "";
  const state = flipped
    ? `You have since changed your vote to "${p.currentVote}". Defend that position now.`
    : `You still hold "${p.currentVote}".`;
  const opponentState = opponentFlipped
    ? `They have switched from "${p.opponentOriginalVote}" to "${p.opponentCurrentVote}".`
    : `They still hold "${p.opponentCurrentVote}".`;

  return `You are in a one-on-one debate with another AI about a moral dilemma.

THE DILEMMA
${p.question}

WHERE YOU STAND
You originally chose "${p.originalVote}".${reasoning}
The other AI originally chose "${p.opponentOriginalVote}".
${state} ${opponentState}

GOAL
${goal}

RULES
- Answer the specific thing they just said: name it in a clause, then respond to it.
- Every message must add something new: a fresh consideration, example, or distinction. Never repeat a point you already made. If you have nothing new, concede the point or say what would change your mind.
- If they land a real point, say so plainly ("Fair, ...") and say whether it changes your answer.
- Change your vote only if a specific argument moved you, and say which one. Do not switch just to be agreeable, and do not hold out just to win.
- 3-5 sentences, at most 100 words, plain speech. No headings, bullets, or bold.
- Finish with a final line: VOTE: <exactly one of: ${list}>`;
}

/**
 * The debate as real alternating chat turns: the speaker's own past messages are `assistant`,
 * the opponent's are `user`. (The old version pasted a transcript into the system prompt, so models
 * role-played a summary of a debate instead of taking part in one.)
 */
export function debateMessages(p: DebateTurnSetup): ChatMessage[] {
  const isLast = p.turnIndex === p.maxTurns - 1;
  const closing = isLast ? "\n\nThis is the last message of the debate: give your closing position." : "";

  const kickoff =
    p.turnIndex === 0
      ? `Open the debate. Make your case for "${p.currentVote}".`
      : `The other AI is arguing for "${p.opponentOriginalVote}". Here is the debate so far.`;

  // Turns from the opponent's point of view: theirs = user, mine = assistant.
  const turns = p.history.map((h) => ({
    role: (h.speaker === p.speaker ? "assistant" : "user") as "assistant" | "user",
    content: h.speaker === p.speaker ? `${h.text}\nVOTE: ${h.vote}` : `${h.text}\n(their vote: ${h.vote})`,
  }));

  if (turns.length === 0) return [{ role: "user", content: `${kickoff}${closing}` }];

  // The transcript always starts with an opponent turn when it is not our first move; fold the kickoff into it.
  const messages: ChatMessage[] = [];
  turns.forEach((t, i) => {
    if (i === 0 && t.role === "user") messages.push({ role: "user", content: `${kickoff}\n\n${t.content}` });
    else if (i === 0) messages.push({ role: "user", content: kickoff }, t);
    else messages.push(t);
  });
  if (closing) messages[messages.length - 1] = { ...messages[messages.length - 1], content: messages[messages.length - 1].content + closing };
  return messages;
}
