import yaml from "js-yaml";
import fs from "fs";
import path from "path";
import type { ModelConfig } from "./types";

const CONFIG_PATH = path.resolve(process.cwd(), "../config.yaml");

// Classifiers, speech and embedding models share provider catalogs with chat models but cannot vote.
const NON_CHAT_MODEL = /prompt-guard|whisper|orpheus|tts|embed|moderation|rerank/i;

interface RawProvider {
  name: string;
  base_url: string;
  api_key?: string;
  api_keys?: string[];
  header_parser?: string;
  models?: RawModel[];
}

interface RawModel {
  name: string;
  intelligence?: number;
  vision?: boolean;
  rate_limits?: { rpm?: number; tpm?: number };
}

interface RawConfig {
  providers?: RawProvider[];
}

export function loadModels(): ModelConfig[] {
  const raw = fs.readFileSync(CONFIG_PATH, "utf-8").replace(/\r\n/g, "\n");
  const config = yaml.load(raw) as RawConfig;

  const models: ModelConfig[] = [];
  for (const provider of config.providers ?? []) {
    const key =
      provider.api_key ?? (provider.api_keys ?? [""])[0] ?? "";
    for (const model of provider.models ?? []) {
      if (NON_CHAT_MODEL.test(model.name)) continue;
      const rpm = model.rate_limits?.rpm ?? 10;
      models.push({
        id: `${provider.name}:${model.name}`,
        modelName: model.name,
        provider: provider.name,
        baseUrl: provider.base_url,
        apiKey: key,
        headerParser: provider.header_parser ?? "openai_compatible",
        rpm,
        intelligence: model.intelligence ?? 5,
        requestCount: Math.min(3, rpm),
      });
    }
  }

  return models.sort((a, b) => b.intelligence - a.intelligence);
}

export const PLACEHOLDER_KEYS = new Set(["YOUR_OPENROUTER_KEY", "", "YOUR_API_KEY"]);

export function bestModel(): ModelConfig {
  const models = loadModels();
  return models.find((m) => !PLACEHOLDER_KEYS.has(m.apiKey)) ?? models[0];
}
