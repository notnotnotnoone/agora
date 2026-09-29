"use client";

import { useState } from "react";
import { DILEMMAS, shuffleDilemma } from "@/lib/dilemmas";
import { MAX_VOTES } from "@/lib/limits";
import { DEFAULT_TEMPERATURE, MAX_TEMPERATURE, MIN_TEMPERATURE } from "@/lib/temperature";
import { Box } from "./ui";

export const DEFAULT_VOTES = 20;

export function DilemmaForm({
  live,
  available,
  onRun,
  onStop,
}: {
  live: boolean;
  /** Models flexrouter can route to; each votes once before any votes again. */
  available: number | null;
  onRun: (question: string, votes: number, temperature: number) => void;
  onStop: () => void;
}) {
  const [question, setQuestion] = useState(DILEMMAS[0]);
  // Until the voter count is edited, ask each model once.
  const [votes, setVotes] = useState<number | null>(null);
  const [temperature, setTemperature] = useState(DEFAULT_TEMPERATURE);
  const effective = Math.min(MAX_VOTES, votes ?? Math.max(1, Math.min(DEFAULT_VOTES, available ?? DEFAULT_VOTES)));

  return (
    <Box title="Dilemma" sub="one question, many models">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!live && question.trim()) onRun(question.trim(), effective, temperature);
        }}
      >
        <label htmlFor="question" className="visually-hidden">
          Dilemma
        </label>
        <textarea
          id="question"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          disabled={live}
          maxLength={4000}
          rows={4}
        />
        <div className="dilemma-row">
          <button type="button" className="btn ghost" onClick={() => setQuestion(shuffleDilemma(question))} disabled={live}>
            Shuffle
          </button>
          <label className="field">
            <span className="field-label">Voters</span>
            <input
              type="number"
              min={1}
              max={MAX_VOTES}
              value={effective}
              onChange={(e) => setVotes(Math.max(1, Math.floor(Number(e.target.value)) || 1))}
              disabled={live}
            />
          </label>
          <label className="field" title="Low: steadier, more alike answers. High: more varied and riskier ones. Used for the votes and the debate.">
            <span className="field-label">Temperature</span>
            <input
              type="range"
              min={MIN_TEMPERATURE}
              max={MAX_TEMPERATURE}
              step={0.05}
              value={temperature}
              onChange={(e) => setTemperature(Number(e.target.value))}
              disabled={live}
            />
            <span className="mono field-value">{temperature.toFixed(2)}</span>
          </label>
          <span className="faint">
            {available === null
              ? "waiting for flexrouter…"
              : effective > available
                ? `${available} models available · some vote again`
                : `each model votes once · ${available} available`}
          </span>
          <span className="spacer" />
          {live ? (
            <button type="button" className="btn danger" onClick={onStop}>
              Stop
            </button>
          ) : (
            <button type="submit" className="btn primary" disabled={!question.trim() || available === 0}>
              Ask {effective} model{effective === 1 ? "" : "s"} →
            </button>
          )}
        </div>
      </form>
    </Box>
  );
}
