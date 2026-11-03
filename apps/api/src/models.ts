import { MockAdapter, ModelClient, OpenAICompatibleAdapter, type ModelAdapter, type SourceId } from "@urgesales/engine";

/**
 * Builds the ModelClient from env. Only approved EU sources are wired.
 * With no keys, everything runs on the mock adapter (no data leaves the server).
 */
export function buildModelClient(env = process.env): ModelClient {
  const adapters: Partial<Record<SourceId, ModelAdapter>> = {};

  if (env.MISTRAL_API_KEY) {
    adapters.mistral = new OpenAICompatibleAdapter("mistral", {
      url: "https://api.mistral.ai/v1/chat/completions", apiKey: env.MISTRAL_API_KEY,
      modelName: env.MISTRAL_MODEL ?? "mistral-small-latest", region: "eu-west",
    });
  }
  if (env.AZURE_OPENAI_ENDPOINT && env.AZURE_OPENAI_API_KEY && env.AZURE_OPENAI_DEPLOYMENT) {
    adapters.azure_openai = new OpenAICompatibleAdapter("azure_openai", {
      url: `${env.AZURE_OPENAI_ENDPOINT.replace(/\/$/, "")}/openai/deployments/${env.AZURE_OPENAI_DEPLOYMENT}/chat/completions?api-version=2024-10-21`,
      apiKey: env.AZURE_OPENAI_API_KEY, modelName: env.AZURE_OPENAI_DEPLOYMENT, region: env.AZURE_OPENAI_REGION ?? "swedencentral", auth: "azure",
    });
  }
  if (env.VERTEX_PROJECT_ID && env.VERTEX_ACCESS_TOKEN) {
    const region = env.VERTEX_REGION ?? "europe-west4";
    // Vertex AI exposes an OpenAI-compatible endpoint for Gemini.
    adapters.vertex_gemini = new OpenAICompatibleAdapter("vertex_gemini", {
      url: `https://${region}-aiplatform.googleapis.com/v1/projects/${env.VERTEX_PROJECT_ID}/locations/${region}/endpoints/openapi/chat/completions`,
      apiKey: env.VERTEX_ACCESS_TOKEN, modelName: env.VERTEX_GEMINI_MODEL ?? "google/gemini-2.5-flash", region,
    });
  }
  if (env.SELFHOSTED_BASE_URL && env.SELFHOSTED_MODEL) {
    adapters.selfhosted = new OpenAICompatibleAdapter("selfhosted", {
      url: `${env.SELFHOSTED_BASE_URL.replace(/\/$/, "")}/v1/chat/completions`, apiKey: env.SELFHOSTED_API_KEY ?? "none",
      modelName: env.SELFHOSTED_MODEL, region: env.SELFHOSTED_REGION ?? "eu-central",
    });
  }
  // Claude via Vertex/Bedrock uses a non-OpenAI wire format: adapter planned (docs/ROADMAP.md).

  adapters.mock = new MockAdapter(demoResponder);
  return new ModelClient(adapters, { fallbackToMock: true });
}

/** Demo responder: grounded, short, PT-PT-aware. Used when no keys are set. */
function demoResponder(messages: { role: string; content: string }[]): string {
  const sys = messages[0]?.content ?? "";
  const user = messages[messages.length - 1]?.content ?? "";
  if (sys.includes('Return JSON {"subject"')) {
    try {
      const p = JSON.parse(user) as { seller: { company: string; products: string }; buyer: { company: string; contactName?: string; fitReasons?: string[] } };
      const hi = p.buyer.contactName ? `Dear ${p.buyer.contactName},` : `Hello ${p.buyer.company} team,`;
      return JSON.stringify({
        subject: `${p.seller.company}: ${p.seller.products.split(",")[0]} for ${p.buyer.company}`,
        body: `${hi}\n\nI noticed ${p.buyer.company} ${p.buyer.fitReasons?.[0]?.toLowerCase() ?? "works in our category"}. ${p.seller.company} is a Portuguese manufacturer of ${p.seller.products}. Would a 15-minute call next week be useful to see if our range fits your assortment?\n\nBest regards`,
      });
    } catch { /* fall through */ }
  }
  const k = sys.split("KNOWLEDGE:")[1]?.trim();
  if (!k || k === "(none)") return sys.includes("HANDOVER") ? "HANDOVER" : "Thank you for your message. Our team will follow up shortly with the details. Could we schedule a short call?";
  const first = k.split("\n")[0]!.replace(/^\[K\d+\] \(\w+\) /, "");
  const fact = first.includes(" — ") ? first.split(" — ")[1]! : first;
  return sys.includes("PT-PT") ? `${fact} Posso ajudar em mais alguma coisa?` : `${fact} Can I help with anything else?`;
}
