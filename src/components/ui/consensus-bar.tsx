"use client";

import { motion } from "framer-motion";
import { SEGMENT_COLORS, LABEL_COLORS } from "@/lib/choice-colors";

interface ConsensusBarProps {
  choices: string[];
  voteCounts: Map<string, number>;
  pendingCount: number;
  targetCount: number;
  collectedCount: number;
}

export function ConsensusBar({
  choices,
  voteCounts,
  pendingCount,
  targetCount,
  collectedCount,
}: ConsensusBarProps) {
  const total = choices.reduce((sum, c) => sum + (voteCounts.get(c) ?? 0), 0);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">Consensus</span>
        <span>
          {total > 0 ? (
            choices.map((c, i) => {
              const count = voteCounts.get(c) ?? 0;
              const pct = Math.round((count / total) * 100);
              return (
                <span key={c}>
                  {i > 0 && <span className="mx-1">·</span>}
                  <span className={`font-medium ${LABEL_COLORS[i % LABEL_COLORS.length]}`}>
                    {pct}% {c}
                  </span>
                </span>
              );
            })
          ) : (
            <span>awaiting responses…</span>
          )}
          {pendingCount > 0 && (
            <span className="ml-2 text-muted-foreground">({pendingCount} pending)</span>
          )}
        </span>
      </div>

      <div className="h-3 w-full rounded-full bg-muted overflow-hidden">
        {total > 0 ? (
          <div className="h-full flex">
            {choices.map((c, i) => {
              const count = voteCounts.get(c) ?? 0;
              const pct = total === 0 ? 0 : (count / total) * 100;
              return (
                <motion.div
                  key={c}
                  className={`h-full ${SEGMENT_COLORS[i % SEGMENT_COLORS.length]} ${i === 0 ? "rounded-l-full" : ""} ${i === choices.length - 1 ? "rounded-r-full" : ""}`}
                  animate={{ width: `${pct}%` }}
                  transition={{ type: "spring", stiffness: 200, damping: 30 }}
                />
              );
            })}
          </div>
        ) : (
          <div className="h-full w-full bg-muted animate-pulse rounded-full" />
        )}
      </div>

      <div className="flex items-center justify-between text-xs">
        <div className="flex gap-3">
          {choices.map((c, i) => {
            const count = voteCounts.get(c) ?? 0;
            return (
              <span key={c} className={LABEL_COLORS[i % LABEL_COLORS.length]}>
                {count} {c}
              </span>
            );
          })}
        </div>
        <span className="text-muted-foreground">
          {collectedCount} / {targetCount} answers
        </span>
      </div>
    </div>
  );
}
