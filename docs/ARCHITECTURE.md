# Architecture

```
Channels      email · WhatsApp (BSP) · website widget · LinkedIn (assisted)
   │
Agent runtime AgentRun: trigger → load context → plan → route → tools → policy check → act / ask approval → audit
   │
Model router  data class + task + language + budget → EU model + fallbacks
Knowledge     approved items only (keyword search, accent-folded; embeddings later)
Guardrails    approvals · country outbound rules · safety redirect · PII masking · AI disclosure
Connectors    calendar · CRM · CSV (MVP)
Platform      SQLite (EU volume) · roles · PT-PT/EN UI
   │
Sector packs  Health (H1, H2) · Export (E1, E4)
```

## Data classes

Every model call carries one: `public < business < personal < health`. The strictest one touched wins (`maxDataClass`). Health tenants are forced to `health` for every call, whatever the pack code asks for.

## Agent run

`AgentRun` (packages/engine/src/runtime/run.ts) is the only way packs talk to models or act:

- `run.llm()` — routes the call, enforces the data class ceiling and monthly AI budget, logs model, cost, route reason and a PII-masked preview.
- `run.propose(action)` — evaluates the tenant's approval policy. Allowed → executor runs it. Otherwise → approval inbox. Denied (daily cap) → nothing happens.
- `run.handover()` — creates a staff task with a summary. Urgent for emergencies and complaints.
- `run.finish()` — writes a summary entry.

## Store

`Store` is an interface. `MemoryStore` serves tests; `SqliteStore` (apps/api/src/db.ts) uses `node:sqlite`, so there are no native dependencies. Swap in Postgres behind the same interface when running more than one instance.

## Shared vs pack code

| Module | Engine | Export | Health |
|---|---|---|---|
| Runtime, router, guardrails, audit | ✓ | uses | uses |
| Approvals, handover, inbox, report | ✓ | uses | uses |
| Follow-up & reminder scheduling | ✓ | uses | uses |
| Buyer scoring, outreach writer, reply classifier | | ✓ | |
| Booking flow, reminders, waitlist | | | ✓ |
