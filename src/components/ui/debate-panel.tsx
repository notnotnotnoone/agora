"use client";

import { motion, AnimatePresence } from "framer-motion";
import { BADGE_COLORS, choiceIndex } from "@/lib/choice-colors";
import type { DebatePair, PairState } from "@/lib/types";

interface DebatePanelProps {
  pair: DebatePair;
  state: PairState;
  choices: string[];
  persuaderName: string;
  persuadeeName: string;
}

export function DebatePanel({ pair, state, choices, persuaderName, persuadeeName }: DebatePanelProps) {
  const persuaderOriginalBadge = BADGE_COLORS[choiceIndex(pair.persuaderVote, choices)];
  const persuadeeOriginalBadge = BADGE_COLORS[choiceIndex(pair.persuadeeVote, choices)];

  const consensus =
    state.finalVotePersuader !== null &&
    state.finalVotePersuadee !== null &&
    state.finalVotePersuader.toLowerCase() === state.finalVotePersuadee.toLowerCase();

  return (
    <div className="space-y-4">
      {/* Matchup header */}
      <div className="flex items-center justify-between text-xs text-muted-foreground border border-border rounded-lg px-4 py-2 bg-muted/20">
        <span className="flex items-center gap-1.5">
          <span className={`rounded px-1.5 py-0.5 font-semibold ${persuaderOriginalBadge}`}>
            {pair.persuaderVote}
          </span>
          {persuaderName}
        </span>
        <span className="font-medium">vs</span>
        <span className="flex items-center gap-1.5">
          {persuadeeName}
          <span className={`rounded px-1.5 py-0.5 font-semibold ${persuadeeOriginalBadge}`}>
            {pair.persuadeeVote}
          </span>
        </span>
      </div>

      {/* Chat timeline */}
      <div className="space-y-5">
        {state.turns.map((turn, i) => {
          const isPersuader = turn.speaker === "persuader";
          const name = isPersuader ? persuaderName : persuadeeName;
          const voteBadge = turn.done ? BADGE_COLORS[choiceIndex(turn.vote, choices)] : null;
          const prevVote = (() => {
            for (let j = i - 1; j >= 0; j--) {
              if (state.turns[j].speaker === turn.speaker) return state.turns[j].vote;
            }
            return isPersuader ? pair.persuaderVote : pair.persuadeeVote;
          })();
          const justFlipped = turn.done && turn.vote.toLowerCase() !== prevVote.toLowerCase();

          return (
            <motion.div
              key={i}
              initial={{ opacity: 0, x: isPersuader ? 20 : -20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ type: "spring", stiffness: 380, damping: 30 }}
              className={`flex flex-col gap-1.5 ${isPersuader ? "items-end" : "items-start"}`}
            >
              <span className="text-xs text-muted-foreground px-1">{name}</span>
              <div
                className={`max-w-[82%] rounded-2xl border px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                  isPersuader
                    ? "rounded-tr-sm bg-primary/10 border-primary/20"
                    : "rounded-tl-sm bg-card border-border"
                }`}
              >
                {turn.done ? (
                  turn.text || <span className="italic text-muted-foreground">(No response)</span>
                ) : (
                  <>
                    {turn.text}
                    <span className="inline-block w-1 h-3 bg-foreground/60 animate-pulse ml-0.5 align-middle" />
                  </>
                )}
              </div>

              <AnimatePresence>
                {turn.done && voteBadge && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.8 }}
                    animate={{ opacity: 1, scale: 1 }}
                    className="flex items-center gap-1.5 px-1"
                  >
                    {justFlipped && (
                      <span className="text-xs text-amber-600 font-medium">↺ flipped</span>
                    )}
                    <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${voteBadge} ${justFlipped ? "ring-1 ring-amber-400" : ""}`}>
                      {turn.vote}
                    </span>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          );
        })}

        {/* Verdict */}
        <AnimatePresence>
          {state.done && state.finalVotePersuader !== null && state.finalVotePersuadee !== null && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ type: "spring", stiffness: 400, damping: 28 }}
              className="pt-1"
            >
              {consensus ? (
                <div className="flex justify-center">
                  <div className="flex items-center gap-2 rounded-full border border-green-300 bg-green-50 px-4 py-2 text-sm font-medium text-green-800">
                    <span>✓ Consensus</span>
                    <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${BADGE_COLORS[choiceIndex(state.finalVotePersuader, choices)]}`}>
                      {state.finalVotePersuader}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="flex justify-center gap-3 flex-wrap">
                  <div className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium ${
                    state.flippedPersuader ? "bg-amber-50 border-amber-300 text-amber-800" : "bg-muted border-border text-muted-foreground"
                  }`}>
                    <span>{persuaderName}</span>
                    <span>{state.flippedPersuader ? "↺" : "🔒"}</span>
                    <span className={`rounded px-1.5 py-0.5 font-semibold ${BADGE_COLORS[choiceIndex(state.finalVotePersuader, choices)]}`}>
                      {state.finalVotePersuader}
                    </span>
                  </div>
                  <div className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium ${
                    state.flippedPersuadee ? "bg-amber-50 border-amber-300 text-amber-800" : "bg-muted border-border text-muted-foreground"
                  }`}>
                    <span>{persuadeeName}</span>
                    <span>{state.flippedPersuadee ? "↺" : "🔒"}</span>
                    <span className={`rounded px-1.5 py-0.5 font-semibold ${BADGE_COLORS[choiceIndex(state.finalVotePersuadee, choices)]}`}>
                      {state.finalVotePersuadee}
                    </span>
                  </div>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
