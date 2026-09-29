export interface ModelConfig {
  id: string;
  modelName: string;
  provider: string;
  baseUrl: string;
  apiKey: string;
  headerParser: string;
  rpm: number;
  intelligence: number;
  requestCount: number;
}

export interface ModelConfigPublic extends Omit<ModelConfig, "apiKey"> {}

export interface ResponseEntry {
  modelId: string;
  requestIndex: number;
  status: "pending" | "streaming" | "done" | "failed";
  reasoning: string;
  optionReasons: Record<string, string>;
  vote: string | null;
  rawText: string;
  error?: string;
}

export type RunEvent =
  | { type: "response_start"; modelId: string; requestIndex: number }
  | { type: "response_token"; modelId: string; requestIndex: number; token: string }
  | { type: "response_done"; modelId: string; requestIndex: number; vote: string | null; reasoning: string; optionReasons: Record<string, string> }
  | { type: "response_error"; modelId: string; requestIndex: number; error: string }
  | { type: "all_done" };

export interface DebatePair {
  persuaderId: string;
  persuaderVote: string;
  persuaderReasoning: string;
  persuadeeId: string;
  persuadeeVote: string;
  persuadeeReasoning: string;
}

export interface DebateTurn {
  speaker: "persuader" | "persuadee";
  text: string;
  vote: string;
  flipped: boolean;
  done: boolean;
}

export type DebateEvent =
  | { type: "pair_start"; pairIndex: number }
  | { type: "turn_start"; pairIndex: number; turnIndex: number; speaker: "persuader" | "persuadee" }
  | { type: "turn_token"; pairIndex: number; turnIndex: number; token: string }
  | { type: "turn_done"; pairIndex: number; turnIndex: number; text: string; vote: string; flipped: boolean }
  | { type: "verdict"; pairIndex: number; finalVotePersuader: string; finalVotePersuadee: string; flippedPersuader: boolean; flippedPersuadee: boolean }
  | { type: "all_done" };

export interface PairState {
  started: boolean;
  turns: DebateTurn[];
  finalVotePersuader: string | null;
  finalVotePersuadee: string | null;
  flippedPersuader: boolean | null;
  flippedPersuadee: boolean | null;
  done: boolean;
}
