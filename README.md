# UrgeSales — AI agent teams for small businesses

A platform where AI **agents** (not chatbots) find customers, talk to them in their language, follow up and book meetings — each task routed to the right AI model, with the business owner approving what matters.

Built for clinics and exporters, with privacy-first model routing (EU data rules supported out of the box). This repository is the **MVP**.

| Launch pack | MVP workflows |
|---|---|
| **Health Pack** — private clinics (dental, physio, aesthetic…) | **H1** enquiry → booking (WhatsApp, web, email) · **H2** reminders 48 h / 24 h / 3 h, waitlist |
| **Export Pack** — manufacturers (furniture, footwear, textiles, cork…) | **E3** win back past buyers (lawful in every market, fastest results) · **E1** score buyers → country rules → personalised outreach → approval → follow-ups day 4/9/16 · **E4** inbound enquiries |

## What is in the box

```
packages/engine   Shared engine (~70% of the product)
  router/         Multi-model router — EU endpoints only, routed by task + data class + language + budget
  policy/         Approval policies (approve everything / auto FAQ / auto within limits), 24 h expiry
  compliance/     Country outbound rules (PT, FR, GB, NL, DE, ES, IT, US, AE, SA) + GDPR Art. 14 notices
  guardrails/     Health safety redirect (112), clinical-question handover, medical-advice output filter,
                  AI disclosure (EU AI Act Art. 50), PII masking, NIF validation
  runtime/        Agent run (trigger → plan → route → tools → policy → act/approve → audit), knowledge search,
                  follow-up and reminder scheduling
packages/packs    Health Pack (H1, H2) and Export Pack (E1, E4)
apps/api          Fastify API + SQLite (node:sqlite), auth with roles, approvals inbox, handovers,
                  audit log, weekly report, public widget + GDPR objection endpoints
apps/web          Dashboard (PT-PT / EN, no build step), embeddable website widget, objection page
```

## Quick start

Requires **Node 22.5+** and **pnpm 9**.

```bash
pnpm install
cp .env.example .env          # leave AI keys empty to run fully offline with the mock model
pnpm seed                     # demo clinic + demo exporter
pnpm dev                      # http://localhost:8080
pnpm test                     # 47 tests: engine, packs, API
```

Demo logins (password `demo-password-123`):

- `clinica@demo.urgesales.com` — Clínica Dentária Sorriso Porto (Health Pack)
- `export@demo.urgesales.com` — Móveis Ferreira Lda (Export Pack)

Try **Testar agente** (Test agent) in the dashboard, then check **Aprovações**, **Passagens** and **Registo**.

Or with Docker: `docker compose up --build` (then run `pnpm seed` inside the container).

## Non-negotiable rules enforced in code

| Rule (PRD) | Where |
|---|---|
| No customer data to non-EU or non-approved model APIs; DeepSeek / Kimi only as self-hosted EU weights | `engine/src/router/providers.ts`, `client.ts` (`assertEndpointAllowed`) |
| Health tenants use EU-native / self-hosted models only | `router.ts` + `runtime/run.ts` forces `health` data class |
| Health agents never give medical advice; emergencies get a fixed 112 message + urgent staff alert | `guardrails/safety.ts`, `packs/src/health/frontdesk.ts` |
| Booking chats collect only name, phone, appointment type, preferred time | `frontdesk.ts` |
| Outreach and prices always need owner approval | `policy/approvals.ts` |
| No cold email to DE / ES / IT; other countries only after counsel sign-off | `compliance/outbound.ts`, Settings page |
| Art. 14 source notice + objection link in every first-touch message; permanent suppression list | `outbound.ts`, `packs/src/export/outreach.ts`, `/object.html` |
| Same neutral review request to every patient (no review gating) | `send_review_request` has no satisfaction filter |
| Every step, model call, cost and approval is audited | `runtime/run.ts`, `/api/audit` |

## Configure real AI models

Set keys in `.env` (see `.env.example`). Supported now: **Mistral (EU)**, **Azure OpenAI (EU data zone)**, **Gemini on Vertex AI (EU region)**, **self-hosted open-weight models** (any OpenAI-compatible server on EU infrastructure). Claude via Vertex / Bedrock EU is next (different wire format). Unconfigured sources fall back to the next allowed model, then to the offline mock.

## CI

The GitHub Actions workflow is in `ci/github-actions-ci.yml`. To enable it, move it to `.github/workflows/ci.yml` (pushing workflow files needs a token with the **Workflows** permission).

## Docs

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — engine, agent run, data classes
- [`docs/MODEL-POLICY.md`](docs/MODEL-POLICY.md) — approved model sources and routing
- [`docs/COMPLIANCE.md`](docs/COMPLIANCE.md) — GDPR, AI Act, health, outbound — and what still needs counsel
- [`docs/API.md`](docs/API.md) — endpoints
- [`docs/ROADMAP.md`](docs/ROADMAP.md) — what is not built yet

> Legal rules in this code are a planning summary, **not legal advice**. Have a local lawyer confirm them before the first paying customer.
