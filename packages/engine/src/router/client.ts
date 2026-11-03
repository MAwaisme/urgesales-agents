import type { ModelSpec, SourceId } from "./providers.ts";
import { BLOCKED_HOST_HINTS, isEuRegion } from "./providers.ts";
import { route, type RouteRequest } from "./router.ts";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface CompletionResult {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costEur: number;
}

/** One adapter per approved source. */
export interface ModelAdapter {
  source: SourceId;
  complete(model: ModelSpec, messages: ChatMessage[], opts?: { json?: boolean }): Promise<CompletionResult>;
}

/** Throws if an endpoint is on the block list or outside the EU. */
export function assertEndpointAllowed(url: string, region: string): void {
  const lower = url.toLowerCase();
  if (BLOCKED_HOST_HINTS.some((h) => lower.includes(h))) {
    throw new Error(`Endpoint ${url} is not an approved source (PRD 06). Use self-hosted EU weights instead.`);
  }
  if (!isEuRegion(region)) throw new Error(`Region "${region}" is not an EU region.`);
}

/**
 * OpenAI-compatible chat adapter. Used for Mistral (EU), Azure OpenAI (EU data zone)
 * and self-hosted open-weight servers (vLLM / TGI) on EU infrastructure.
 */
export class OpenAICompatibleAdapter implements ModelAdapter {
  constructor(
    public source: SourceId,
    private cfg: { url: string; apiKey: string; modelName: string; region: string; auth?: "bearer" | "azure" },
  ) {
    assertEndpointAllowed(cfg.url, cfg.region);
  }

  async complete(model: ModelSpec, messages: ChatMessage[], opts?: { json?: boolean }): Promise<CompletionResult> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.cfg.auth === "azure") headers["api-key"] = this.cfg.apiKey;
    else headers.authorization = `Bearer ${this.cfg.apiKey}`;

    const res = await fetch(this.cfg.url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: this.cfg.modelName,
        messages,
        temperature: 0.4,
        ...(opts?.json ? { response_format: { type: "json_object" } } : {}),
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`${this.source} ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = (await res.json()) as {
      choices: { message: { content: string } }[];
      usage?: { prompt_tokens: number; completion_tokens: number };
    };
    const inT = data.usage?.prompt_tokens ?? 0;
    const outT = data.usage?.completion_tokens ?? 0;
    return {
      text: data.choices[0]?.message.content ?? "",
      model: model.id,
      inputTokens: inT,
      outputTokens: outT,
      costEur: ((inT + outT) / 1_000_000) * model.costPerMTokEur,
    };
  }
}

/**
 * Deterministic mock for tests, demos and keyless local runs.
 * It never sends data anywhere.
 */
export class MockAdapter implements ModelAdapter {
  source = "mock" as const;
  constructor(private responder?: (messages: ChatMessage[], model: ModelSpec) => string) {}

  async complete(model: ModelSpec, messages: ChatMessage[]): Promise<CompletionResult> {
    const last = messages[messages.length - 1]?.content ?? "";
    const text = this.responder ? this.responder(messages, model) : `[mock:${model.id}] ${last.slice(0, 160)}`;
    return {
      text,
      model: `mock(${model.id})`,
      inputTokens: Math.ceil(last.length / 4),
      outputTokens: Math.ceil(text.length / 4),
      costEur: 0,
    };
  }
}

export interface RunResult extends CompletionResult {
  tried: string[];
  routeReason: string;
}

/** Routes, calls, and falls back on error (PRD 06, R3). */
export class ModelClient {
  constructor(
    private adapters: Partial<Record<SourceId, ModelAdapter>>,
    private opts: { fallbackToMock: boolean } = { fallbackToMock: true },
  ) {}

  configuredSources(): SourceId[] {
    return Object.keys(this.adapters) as SourceId[];
  }

  async run(req: RouteRequest, messages: ChatMessage[], o?: { json?: boolean }): Promise<RunResult> {
    const decision = route(req);
    const tried: string[] = [];
    for (const m of [decision.primary, ...decision.fallbacks]) {
      const adapter = this.adapters[m.source];
      if (!adapter) continue;
      tried.push(m.id);
      try {
        return { ...(await adapter.complete(m, messages, o)), tried, routeReason: decision.reason };
      } catch {
        // fall through to the next allowed model
      }
    }
    if (this.opts.fallbackToMock) {
      const mock = this.adapters.mock ?? new MockAdapter();
      tried.push("mock");
      return { ...(await mock.complete(decision.primary, messages)), tried, routeReason: decision.reason };
    }
    throw new Error(`All models failed: ${tried.join(", ") || "no adapters configured"}`);
  }
}
