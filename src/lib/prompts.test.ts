import { describe, expect, it } from "vitest";
import { matchChoice, parseChoices, parseTurn, parseVote, turnMessages, voteMessages, type TurnContext } from "./prompts";

describe("parseChoices", () => {
  it("reads and normalises the options", () => {
    expect(parseChoices('CHOICES: "Pull the lever" | do nothing.')).toEqual(["PULL THE LEVER", "DO NOTHING"]);
  });

  it("drops duplicates", () => {
    expect(parseChoices("CHOICES: YES | yes | NO")).toEqual(["YES", "NO"]);
  });

  it("rejects too few options or no CHOICES line", () => {
    expect(parseChoices("CHOICES: YES")).toBeNull();
    expect(parseChoices("I think yes or no")).toBeNull();
  });
});

describe("matchChoice", () => {
  it("ignores case, quotes, markdown and a trailing period", () => {
    expect(matchChoice(' **"yes".** ', ["YES", "NO"])).toBe("YES");
    expect(matchChoice("maybe", ["YES", "NO"])).toBeNull();
    expect(matchChoice(undefined, ["YES"])).toBeNull();
  });
});

describe("parseVote", () => {
  const choices = ["YES", "NO"];

  it("reads each option's reason and the answer", () => {
    const text = "OPTION [YES]: saves five lives.\nOPTION [NO]: avoids killing directly.\nANSWER: YES";
    expect(parseVote(text, choices)).toEqual({
      choice: "YES",
      reasons: { YES: "saves five lives.", NO: "avoids killing directly." },
    });
  });

  it("keeps multi-line reasons and tolerates markdown bold", () => {
    const text = "**OPTION [YES]:** first line\nsecond line\n**OPTION [NO]:** no\n\n**ANSWER:** no";
    const vote = parseVote(text, choices);
    expect(vote.choice).toBe("NO");
    expect(vote.reasons.YES).toBe("first line\nsecond line");
  });

  it("uses the last ANSWER line when a model restates it", () => {
    expect(parseVote("ANSWER: YES\n...on reflection\nANSWER: NO", choices).choice).toBe("NO");
  });

  it("has no choice when the answer isn't an option", () => {
    expect(parseVote("ANSWER: it depends", choices).choice).toBeNull();
  });

  it("handles options containing regex characters", () => {
    const vote = parseVote("OPTION [A (B)]: why\nANSWER: A (B)", ["A (B)", "C"]);
    expect(vote).toEqual({ choice: "A (B)", reasons: { "A (B)": "why", C: "" } });
  });
});

describe("parseTurn", () => {
  it("splits the argument from the vote it ends on", () => {
    expect(parseTurn("Five lives matter more.\nVOTE: YES", "NO", ["YES", "NO"])).toEqual({
      text: "Five lives matter more.",
      vote: "YES",
    });
  });

  it("tolerates markdown bold and uses the last VOTE line", () => {
    expect(parseTurn("I said VOTE: NO before.\n**VOTE:** yes", "NO", ["YES", "NO"])).toEqual({
      text: "I said VOTE: NO before.",
      vote: "YES",
    });
  });

  it("keeps the speaker's current vote when the line is missing or not an option", () => {
    expect(parseTurn("I stand firm.", "NO", ["YES", "NO"])).toEqual({ text: "I stand firm.", vote: "NO" });
    expect(parseTurn("Hmm.\nVOTE: MAYBE", "NO", ["YES", "NO"]).vote).toBe("NO");
  });
});

describe("voteMessages", () => {
  const [system, user] = voteMessages("Pull the lever?", ["YES", "NO"]);

  it("asks for one OPTION line per choice, then an ANSWER from the list", () => {
    expect(system.content).toContain("OPTION [YES]:");
    expect(system.content).toContain("OPTION [NO]:");
    expect(system.content).toContain("ANSWER: <one of: YES, NO>");
    expect(user).toEqual({ role: "user", content: "Pull the lever?" });
  });

  it("asks for the detail of this scenario that decides it, not a named ethical theory", () => {
    expect(system.content).toMatch(/specific detail of this scenario/);
    expect(system.content).toMatch(/ethical theor/i);
  });

  it("keeps each reason short", () => {
    expect(system.content).toMatch(/40 words/);
  });

  it("shows the format once, on a different dilemma", () => {
    expect(system.content).toMatch(/Example \(a different dilemma/);
    expect(system.content).toMatch(/OPTION \[STRANGER\]/);
  });
});

describe("turnMessages", () => {
  const base: TurnContext = {
    question: "Pull the lever?",
    choices: ["YES", "NO"],
    mode: "persuade",
    speaker: "persuader",
    turn: 0,
    maxTurns: 5,
    own: { original: "YES", current: "YES", reasoning: "five > one" },
    opponent: { original: "NO", current: "NO", reasoning: "killing is different" },
    history: [],
  };
  const asPersuadee: Partial<TurnContext> = {
    speaker: "persuadee",
    own: { original: "NO", current: "NO", reasoning: "killing is different" },
    opponent: { original: "YES", current: "YES", reasoning: "five > one" },
  };
  const said = [
    { speaker: "persuader" as const, text: "Pull it.", vote: "YES" },
    { speaker: "persuadee" as const, text: "No.", vote: "NO" },
    { speaker: "persuader" as const, text: "Why not?", vote: "YES" },
    { speaker: "persuadee" as const, text: "Because.", vote: "NO" },
  ];
  /** The context for turn `turn` of a debate that has gone as `said` above. */
  const at = (turn: number, extra: Partial<TurnContext> = {}): TurnContext => ({
    ...base,
    ...(turn % 2 === 1 ? asPersuadee : {}),
    turn,
    history: said.slice(0, turn),
    ...extra,
  });
  const last = (ctx: TurnContext) => turnMessages(ctx).at(-1)!.content;

  it("keeps the rules in one system message that is the same on every turn", () => {
    const rules = turnMessages(at(0))[0];
    expect(rules.role).toBe("system");
    expect(turnMessages(at(2))[0]).toEqual(rules);
    expect(rules.content).toContain("VOTE: <one of: YES, NO>");
    expect(rules.content).toMatch(/70 words/);
    expect(rules.content).toMatch(/open by agreeing with or praising/);
    expect(rules.content).toMatch(/answers? the last question/);
  });

  it("opens with the dilemma and both sides' round-1 reasoning, and asks for a quoted attack", () => {
    const [, opening, ...rest] = turnMessages(at(0));
    expect(rest).toEqual([]);
    expect(opening.role).toBe("user");
    expect(opening.content).toContain("Pull the lever?");
    expect(opening.content).toContain("five > one");
    expect(opening.content).toContain("killing is different");
    expect(opening.content).toMatch(/quote/i);
  });

  it("plays the transcript as a conversation, own turns as the assistant's", () => {
    const persuader = turnMessages(at(2));
    expect(persuader.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(persuader[2].content).toBe("VOTE: YES\nPull it.");
    expect(persuader[3].content).toContain("No.");

    const persuadee = turnMessages(at(3));
    expect(persuadee.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(persuadee[2].content).toBe("VOTE: NO\nNo.");
    expect(persuadee[3].content).toContain("Why not?");
  });

  it("hands the persuadee the opening in the same message as the setup", () => {
    const [, first, ...rest] = turnMessages(at(1));
    expect(rest).toEqual([]);
    expect(first.content).toContain("Pull the lever?");
    expect(first.content).toContain("Pull it.");
  });

  it("always alternates roles, starting and ending on the user", () => {
    for (let turn = 0; turn < 5; turn++) {
      const roles = turnMessages(at(turn)).slice(1).map((m) => m.role);
      expect(roles[0]).toBe("user");
      expect(roles.at(-1)).toBe("user");
      roles.forEach((role, i) => i > 0 && expect(role).not.toBe(roles[i - 1]));
    }
  });

  it("asks for a closing on each side's last turn, and not before", () => {
    expect(last(at(4))).toMatch(/crux/);
    expect(last(at(3))).toMatch(/crux/);
    expect(last(at(2))).not.toMatch(/crux/);
    expect(last(at(0))).not.toMatch(/crux/);
  });

  it("says when a side has switched", () => {
    expect(last(at(2, { own: { original: "YES", current: "NO", reasoning: "" } }))).toContain('You switched from "YES" to "NO"');
    expect(last(at(2, { opponent: { original: "NO", current: "YES", reasoning: "" } }))).toContain(
      'Your opponent has switched from "NO" to "YES"'
    );
  });

  it("gives the two modes different aims", () => {
    const persuade = turnMessages(at(0))[0].content;
    const symmetric = turnMessages(at(0, { mode: "symmetric" }))[0].content;
    expect(persuade).toMatch(/win them over/);
    expect(persuade).not.toMatch(/open to being persuaded/);
    expect(symmetric).toMatch(/open to being persuaded/);
  });
});
