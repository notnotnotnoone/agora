"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ChevronDown, ChevronRight } from "lucide-react";
import { ModelResponseCard } from "./model-response-card";
import type { ModelConfigPublic, ResponseEntry } from "@/lib/types";

interface ModelResponseListProps {
  models: ModelConfigPublic[];
  responses: Map<string, ResponseEntry[]>;
  choices: string[];
}

function ProviderSection({
  provider,
  models,
  responses,
  choices,
}: {
  provider: string;
  models: ModelConfigPublic[];
  responses: Map<string, ResponseEntry[]>;
  choices: string[];
}) {
  const [expanded, setExpanded] = useState(true);

  const modelsWithResponses = models.filter(
    (m) => (responses.get(m.id)?.length ?? 0) > 0
  );
  if (modelsWithResponses.length === 0) return null;

  return (
    <div className="mb-4">
      <button
        className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1 px-1 hover:text-foreground transition-colors"
        onClick={() => setExpanded((p) => !p)}
      >
        {expanded ? (
          <ChevronDown className="h-3 w-3" />
        ) : (
          <ChevronRight className="h-3 w-3" />
        )}
        {provider}
        <span className="font-normal normal-case tracking-normal">
          ({modelsWithResponses.length} models)
        </span>
      </button>
      <AnimatePresence>
        {expanded && (
          <motion.ul
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            {modelsWithResponses.map((model) => (
              <ModelResponseCard
                key={model.id}
                model={model}
                responses={responses.get(model.id) ?? []}
                choices={choices}
              />
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}

export function ModelResponseList({
  models,
  responses,
  choices,
}: ModelResponseListProps) {
  const byProvider: Record<string, ModelConfigPublic[]> = {};
  for (const m of models) {
    if (!byProvider[m.provider]) byProvider[m.provider] = [];
    byProvider[m.provider].push(m);
  }

  return (
    <div>
      {Object.entries(byProvider).map(([provider, providerModels]) => (
        <ProviderSection
          key={provider}
          provider={provider}
          models={providerModels}
          responses={responses}
          choices={choices}
        />
      ))}
    </div>
  );
}
