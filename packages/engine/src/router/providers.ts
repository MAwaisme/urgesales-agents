import type { DataClass, TaskType } from "../types.ts";

/**
 * Approved model sources (PRD v3, section 06).
 *
 * Hard rule: no customer data is sent to any model API outside this list.
 * Every entry must run in an EU region, be covered by a DPA, and not train on our data.
 * Open-weight models (Llama, Qwen, Kimi or DeepSeek weights) are ONLY allowed via
 * the "selfhosted" source on our own EU infrastructure, never via public consumer APIs.
 */
export type SourceId =
  | "mistral"
  | "azure_openai"
  | "vertex_gemini"
  | "vertex_claude"
  | "bedrock_claude"
  | "selfhosted"
  | "mock";

export interface ModelSpec {
  id: string;
  source: SourceId;
  label: string;
  region: string;
  tier: "top" | "long_context" | "fast";
  dataClasses: DataClass[];
  strengths: TaskType[];
  /** EUR per 1M tokens, blended input/output. Planning figure. */
  costPerMTokEur: number;
  /** PT-PT quality score from our evaluation set, 0..1 (PRD 06, R4). */
  ptPtScore: number;
}

export const EU_REGIONS = new Set([
  "eu", "eu-central", "eu-west", "eu-north", "eu-south",
  "europe-west1", "europe-west3", "europe-west4", "europe-west9", "europe-southwest1",
  "eu-central-1", "eu-west-1", "eu-west-3", "eu-south-2", "eu-north-1",
  "swedencentral", "francecentral", "germanywestcentral", "westeurope", "northeurope",
  "spaincentral", "italynorth",
]);

export function isEuRegion(region: string): boolean {
  return EU_REGIONS.has(region.toLowerCase());
}

/** Planning catalogue. Concrete model names are set per deployment via env. */
export const CATALOGUE: ModelSpec[] = [
  {
    id: "claude@vertex-eu", source: "vertex_claude", label: "Claude (Vertex AI, EU)",
    region: "europe-west4", tier: "top", dataClasses: ["public", "business", "personal"],
    strengths: ["write_persuasive", "converse", "research_long"], costPerMTokEur: 8, ptPtScore: 0.9,
  },
  {
    id: "claude@bedrock-eu", source: "bedrock_claude", label: "Claude (AWS Bedrock, EU)",
    region: "eu-central-1", tier: "top", dataClasses: ["public", "business", "personal"],
    strengths: ["write_persuasive", "converse", "research_long"], costPerMTokEur: 8, ptPtScore: 0.9,
  },
  {
    id: "gpt@azure-eu", source: "azure_openai", label: "GPT (Azure OpenAI, EU data zone)",
    region: "swedencentral", tier: "top", dataClasses: ["public", "business", "personal"],
    strengths: ["write_persuasive", "converse", "translate"], costPerMTokEur: 6, ptPtScore: 0.88,
  },
  {
    id: "gemini-pro@vertex-eu", source: "vertex_gemini", label: "Gemini Pro (Vertex AI, EU)",
    region: "europe-west4", tier: "long_context", dataClasses: ["public", "business", "personal"],
    strengths: ["research_long", "extract", "translate"], costPerMTokEur: 4, ptPtScore: 0.86,
  },
  {
    id: "gemini-flash@vertex-eu", source: "vertex_gemini", label: "Gemini Flash (Vertex AI, EU)",
    region: "europe-west4", tier: "fast", dataClasses: ["public", "business", "personal"],
    strengths: ["extract", "classify"], costPerMTokEur: 0.5, ptPtScore: 0.8,
  },
  {
    id: "mistral-large", source: "mistral", label: "Mistral Large (EU)",
    region: "eu-west", tier: "top", dataClasses: ["public", "business", "personal", "health"],
    strengths: ["converse", "write_persuasive", "translate"], costPerMTokEur: 4, ptPtScore: 0.84,
  },
  {
    id: "mistral-small", source: "mistral", label: "Mistral Small (EU)",
    region: "eu-west", tier: "fast", dataClasses: ["public", "business", "personal", "health"],
    strengths: ["classify", "extract", "converse"], costPerMTokEur: 0.4, ptPtScore: 0.78,
  },
  {
    id: "open-weights@selfhosted-eu", source: "selfhosted", label: "Open-weight model (self-hosted, EU)",
    region: "eu-central", tier: "fast", dataClasses: ["public", "business", "personal", "health"],
    strengths: ["classify", "extract", "translate"], costPerMTokEur: 0.3, ptPtScore: 0.72,
  },
];

/** Hosts that are never permitted, whatever the config says. */
export const BLOCKED_HOST_HINTS = ["deepseek.com", "moonshot.cn", "moonshot.ai"];
