# AI model policy (PRD v3 §06)

Multi-model routing is how the product works, not what we sell. Customers buy outcomes.

## Approved sources

| Source | Access path | Data allowed |
|---|---|---|
| Claude | Vertex AI or AWS Bedrock, EU regions | public, business, personal |
| GPT | Azure OpenAI, EU data zone | public, business, personal |
| Gemini | Vertex AI, EU regions | public, business, personal |
| Mistral | EU API or self-hosted | all, including health |
| Open-weight (Llama, Qwen, Kimi or DeepSeek weights) | **self-hosted on our EU infrastructure only** | all, including health |

Hard-blocked in code: `deepseek.com`, `moonshot.cn`, `moonshot.ai` public APIs, and any non-EU region.

## Routing

`route()` filters by EU region and data class, then scores by: task strength, tier fit (top for persuasive writing, long-context for research, fast for classify/extract), PT-PT quality score, and cost (heavily weighted when the tenant's budget is under €5). Returns a primary model plus 2 fallbacks. `ModelClient` tries them in order and falls back to the offline mock only if nothing is configured.

## Before launch

- Confirm each provider's current DPA, EU-processing and no-training terms.
- Build the PT-PT evaluation set (R4) and replace the planning `ptPtScore` values with measured ones.
