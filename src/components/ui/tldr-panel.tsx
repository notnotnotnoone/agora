"use client";

import { motion, AnimatePresence } from "framer-motion";
import { Sparkles, Loader2 } from "lucide-react";

interface TldrPanelProps {
  visible: boolean;
  synthesizer: string;
  text: string;
  loading: boolean;
}

export function TldrPanel({ visible, synthesizer, text, loading }: TldrPanelProps) {
  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          className="border border-border rounded-lg overflow-hidden bg-card shadow"
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 20 }}
          transition={{ type: "spring", stiffness: 300, damping: 30 }}
        >
          <div className="flex items-center gap-2 px-4 py-3 border-b border-border bg-muted/30">
            <Sparkles className="h-4 w-4 text-amber-500" />
            <span className="text-sm font-semibold">AI Synthesis</span>
            {synthesizer && (
              <span className="text-xs text-muted-foreground ml-1">by {synthesizer}</span>
            )}
            {loading && <Loader2 className="h-3 w-3 animate-spin ml-auto text-muted-foreground" />}
          </div>
          <div className="px-4 py-3">
            {loading && !text && (
              <p className="text-sm text-muted-foreground italic animate-pulse">
                Synthesizing responses…
              </p>
            )}
            {text && (
              <p className="text-sm leading-relaxed whitespace-pre-wrap text-foreground">
                {text}
                {loading && <span className="inline-block w-1 h-3 bg-foreground animate-pulse ml-0.5 align-middle" />}
              </p>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
