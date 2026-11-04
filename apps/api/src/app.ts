import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { z } from "zod";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import {
  AgentRun, CATALOGUE, COUNTRY_RULES, checkOutbound, isExpired, isValidNIF, route,
  type ModelClient, type Tenant, type ProposedAction,
} from "@urgesales/engine";
import { handlePatientMessage, draftOutreach, draftReactivation, handleEnquiry, classifyReplyRules, preScore, type Buyer, type PastBuyer } from "@urgesales/packs";
import type { SqliteStore } from "./db.ts";
import { buildExecutor } from "./channels.ts";
import { hashPassword, newToken, requireRole, verifyPassword, type Role } from "./auth.ts";

export function buildApp(store: SqliteStore, models: ModelClient) {
  const app = Fastify({ logger: process.env.NODE_ENV === "test" ? false : { level: "info" } });
  const executor = buildExecutor(store);
  const deps = (tenant: Tenant) => ({ tenant, store, models, executor });
  const tenantOf = (id: string) => {
    const t = store.getTenant(id);
    if (!t) throw Object.assign(new Error("tenant not found"), { statusCode: 404 });
    return t;
  };

  const owner = requireRole(store, "owner");
  const manager = requireRole(store, "manager");
  const staff = requireRole(store, "staff");
  const viewer = requireRole(store, "viewer");

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    if (err instanceof z.ZodError) return reply.code(400).send({ error: "invalid_input", issues: err.issues });
    reply.code(err.statusCode ?? 500).send({ error: err.message });
  });

  // ---------- static dashboard + public widget
  const webRoot = join(fileURLToPath(new URL(".", import.meta.url)), "../../web");
  app.register(fastifyStatic, { root: webRoot, prefix: "/" });

  app.get("/health", async () => ({ ok: true, models: models.configuredSources() }));

  // ---------- auth
  app.post("/api/auth/signup", async (req) => {
    const b = z.object({
      company: z.string().min(2), nif: z.string().optional(), pack: z.enum(["export", "health"]),
      name: z.string().min(2), email: z.string().email(), password: z.string().min(10), locale: z.enum(["pt-PT", "en"]).default("pt-PT"),
      acceptDpa: z.literal(true),
    }).parse(req.body);
    if (b.nif && !isValidNIF(b.nif)) throw Object.assign(new Error("NIF inválido / invalid NIF"), { statusCode: 400 });
    if (store.userByEmail(b.email)) throw Object.assign(new Error("email already registered"), { statusCode: 409 });
    const tenant = store.createTenant({
      name: b.company, nif: b.nif, pack: b.pack, plan: "pilot", locale: b.locale,
      dataClassCeiling: b.pack === "health" ? "health" : "personal",
      approvalPolicy: { preset: "approve_everything", dailySendCap: 40, maxDiscountPct: 0 },
      monthlyAiBudgetEur: b.pack === "health" ? 15 : 60,
      settings: { dpaAcceptedAt: new Date().toISOString(), counselVerifiedCountries: [] },
    });
    const userId = store.createUser({ tenantId: tenant.id, email: b.email, name: b.name, role: "owner", passwordHash: hashPassword(b.password) });
    const token = newToken({ id: userId, tenantId: tenant.id, email: b.email.toLowerCase(), name: b.name, role: "owner" });
    return { token, tenant };
  });

  app.post("/api/auth/login", async (req, reply) => {
    const b = z.object({ email: z.string().email(), password: z.string() }).parse(req.body);
    const u = store.userByEmail(b.email);
    if (!u || !verifyPassword(b.password, u.password_hash)) return reply.code(401).send({ error: "invalid credentials" });
    const token = newToken({ id: u.id, tenantId: u.tenant_id, email: u.email, name: u.name, role: u.role as Role });
    return { token, user: { name: u.name, email: u.email, role: u.role }, tenant: store.getTenant(u.tenant_id) };
  });

  app.post("/api/auth/logout", { preHandler: viewer }, async (req) => {
    store.revokeToken(req.headers.authorization!.slice(7));
    return { ok: true };
  });

  app.get("/api/me", { preHandler: viewer }, async (req) => ({
    user: req.user, tenant: store.getTenant(req.user!.tenantId), settings: store.tenantSettings(req.user!.tenantId),
  }));

  // ---------- policy (PRD 07.1 step 6)
  app.put("/api/policy", { preHandler: owner }, async (req) => {
    const p = z.object({
      preset: z.enum(["approve_everything", "auto_faq", "auto_within_limits"]),
      dailySendCap: z.number().int().min(0).max(500), maxDiscountPct: z.number().min(0).max(50),
    }).parse(req.body);
    store.updatePolicy(req.user!.tenantId, p);
    return store.getTenant(req.user!.tenantId);
  });

  // ---------- knowledge (PRD 07.1 step 5, 07.5)
  app.get("/api/knowledge", { preHandler: viewer }, async (req) => store.knowledge(req.user!.tenantId));
  app.post("/api/knowledge", { preHandler: manager }, async (req) => {
    const k = z.object({
      id: z.string().optional(), kind: z.enum(["faq", "service", "price", "hours", "policy", "product", "tone"]),
      question: z.string().optional(), content: z.string().min(2).max(2000), approved: z.boolean().default(false),
    }).parse(req.body);
    return { id: store.upsertKnowledge({ ...k, tenantId: req.user!.tenantId }) };
  });
  app.delete("/api/knowledge/:id", { preHandler: manager }, async (req) => {
    store.deleteKnowledge(req.user!.tenantId, (req.params as { id: string }).id);
    return { ok: true };
  });

  // ---------- approvals inbox (PRD 07.2)
  app.get("/api/approvals", { preHandler: staff }, async (req) => {
    const tid = req.user!.tenantId;
    const list = store.listApprovals(tid, "pending");
    for (const a of list) if (isExpired(a.createdAt)) store.decideApproval(a.id, "expired", "system");
    return store.listApprovals(tid, "pending");
  });
  app.post("/api/approvals/:id/decide", { preHandler: staff }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = z.object({ decision: z.enum(["approve", "reject"]), editedText: z.string().optional() }).parse(req.body);
    const tid = req.user!.tenantId;
    const a = store.getApproval(tid, id);
    if (!a || a.status !== "pending") return reply.code(404).send({ error: "not pending" });
    if (isExpired(a.createdAt)) {
      store.decideApproval(id, "expired", "system");
      return reply.code(410).send({ error: "expired — not sent" });
    }
    if (b.decision === "reject") {
      store.decideApproval(id, "rejected", req.user!.email);
      store.audit({ at: new Date().toISOString(), tenantId: tid, runId: a.runId, type: "approval", detail: { id, status: "rejected", by: req.user!.email } });
      return { status: "rejected" };
    }
    const action: ProposedAction = structuredClone(a.action);
    if (b.editedText) {
      if (action.kind === "send_outreach") (action.payload.draft as { body: string }).body = b.editedText;
      else action.payload.text = b.editedText;
    }
    store.decideApproval(id, "approved", req.user!.email, b.editedText ? action.payload : undefined);
    const result = await executor(action);
    if ((action.kind === "reply_custom" || action.kind === "reply_faq") && action.payload.conversationId) {
      store.addMessage({ tenantId: tid, conversationId: String(action.payload.conversationId), channel: action.channel, direction: "out", author: "agent", text: String(action.payload.text) });
    }
    store.audit({ at: new Date().toISOString(), tenantId: tid, runId: a.runId, type: "approval", detail: { id, status: "approved", by: req.user!.email, edited: !!b.editedText, result } });
    return { status: "approved", result };
  });

  // ---------- handovers & conversations (PRD 07.3)
  app.get("/api/handovers", { preHandler: staff }, async (req) => store.listHandovers(req.user!.tenantId));
  app.post("/api/handovers/:id/close", { preHandler: staff }, async (req) => {
    store.closeHandover(req.user!.tenantId, (req.params as { id: string }).id);
    return { ok: true };
  });
  app.get("/api/conversations", { preHandler: staff }, async (req) => store.conversations(req.user!.tenantId));
  app.get("/api/conversations/:id", { preHandler: staff }, async (req) => store.conversation(req.user!.tenantId, (req.params as { id: string }).id));
  app.post("/api/conversations/:id/reply", { preHandler: staff }, async (req) => {
    const b = z.object({ text: z.string().min(1).max(4000), channel: z.enum(["whatsapp", "email", "web"]).default("web") }).parse(req.body);
    return store.addMessage({ tenantId: req.user!.tenantId, conversationId: (req.params as { id: string }).id, channel: b.channel, direction: "out", author: "staff", text: b.text });
  });

  // ---------- audit & report (PRD 05, 07.4)
  app.get("/api/audit", { preHandler: manager }, async (req) => store.auditFor(req.user!.tenantId));
  app.get("/api/report/weekly", { preHandler: viewer }, async (req) => store.weeklyReport(req.user!.tenantId));

  // ---------- Health Pack (H1/H2)
  app.get("/api/appointments", { preHandler: staff }, async (req) => store.appointments(req.user!.tenantId));

  /** Public web-widget endpoint (no auth): one tenant, rate-limited by the reverse proxy. */
  app.post("/api/public/:tenantId/chat", async (req) => {
    const { tenantId } = req.params as { tenantId: string };
    const b = z.object({ conversationId: z.string().min(8).max(80), text: z.string().min(1).max(2000) }).parse(req.body);
    const tenant = tenantOf(tenantId);
    if (tenant.pack === "health") {
      const r = await handlePatientMessage(deps(tenant), { conversationId: `web:${b.conversationId}`, channel: "web", from: "web", text: b.text });
      return { replies: r.replies, outcome: r.outcome };
    }
    const r = await handleEnquiry(deps(tenant), { conversationId: `web:${b.conversationId}`, channel: "web", from: "web", text: b.text });
    return { replies: r.sent ? [r.reply] : ["Obrigado! A nossa equipa responde em breve. / Thank you, our team will reply shortly."], outcome: r.sent ? "answered" : "pending_approval" };
  });

  /** Simulator for the dashboard: test any channel as if a customer wrote. */
  app.post("/api/simulate/inbound", { preHandler: manager }, async (req) => {
    const b = z.object({ conversationId: z.string().min(1), channel: z.enum(["whatsapp", "email", "web"]), from: z.string().default("+351910000000"), text: z.string().min(1), country: z.string().optional(), company: z.string().optional() }).parse(req.body);
    const tenant = tenantOf(req.user!.tenantId);
    if (tenant.pack === "health") return handlePatientMessage(deps(tenant), b);
    return handleEnquiry(deps(tenant), b);
  });

  // ---------- Export Pack (E1/E4)
  app.get("/api/buyers", { preHandler: staff }, async (req) => store.buyers(req.user!.tenantId));
  app.post("/api/buyers/import", { preHandler: manager }, async (req) => {
    const b = z.object({
      buyers: z.array(z.object({
        company: z.string().min(1), country: z.string().length(2), website: z.string().optional(), contactName: z.string().optional(),
        contactEmail: z.string().email().optional(), recipientType: z.enum(["company_generic", "named_person", "sole_trader"]).default("company_generic"),
        description: z.string().optional(), source: z.string().min(2),
        relationship: z.enum(["customer", "past_customer", "fair_contact", "quote_no_order"]).optional(),
        lastOrderAt: z.string().optional(), lastOrderSummary: z.string().optional(), totalOrders: z.number().int().min(0).optional(),
      })).min(1).max(1000),
    }).parse(req.body);
    const ids = b.buyers.map((x) => store.addBuyer(req.user!.tenantId, x));
    return { imported: ids.length };
  });

  const briefSchema = z.object({
    products: z.string().min(3), targetCountries: z.array(z.string().length(2)).min(1), minOrder: z.string().optional(),
    certifications: z.array(z.string()).optional(), excludeDistributors: z.array(z.string()).optional(),
    senderName: z.string().min(2), senderAddress: z.string().min(5), threshold: z.number().min(0).max(100).default(60),
  });

  app.post("/api/export/score", { preHandler: manager }, async (req) => {
    const b = briefSchema.parse(req.body);
    const tenant = tenantOf(req.user!.tenantId);
    const brief = { ...b, company: tenant.name, objectUrl: "" };
    const scored = store.buyers(tenant.id).map((x) => preScore(brief, x as unknown as Buyer));
    for (const s of scored) store.setBuyerScore(tenant.id, s.id, s.fitScore, s.fitScore >= b.threshold ? "qualified" : "low_fit");
    return scored.sort((a, c) => c.fitScore - a.fitScore).map((s) => ({ id: s.id, company: s.company, country: s.country, fitScore: s.fitScore, reasons: s.fitReasons }));
  });

  app.post("/api/export/campaign", { preHandler: manager }, async (req) => {
    const b = briefSchema.extend({ buyerIds: z.array(z.string()).optional() }).parse(req.body);
    const tenant = tenantOf(req.user!.tenantId);
    const settings = store.tenantSettings(tenant.id) as { counselVerifiedCountries?: string[] };
    // Skip buyers already contacted, objected, or with an outreach draft waiting for approval (no duplicates).
    const waiting = new Set(store.listApprovals(tenant.id, "pending").filter((a) => a.action.kind === "send_outreach")
      .map((a) => String((a.action.payload.buyer as { id?: string } | undefined)?.id)));
    const all = store.buyers(tenant.id)
      .filter((x) => !b.buyerIds || b.buyerIds.includes(x.id))
      .filter((x) => !["contacted", "objected", "wrong_person"].includes(x.stage) && !waiting.has(x.id))
      .filter((x) => !x.contactEmail || !store.isSuppressed(tenant.id, String(x.contactEmail)));
    const publicBase = process.env.PUBLIC_BASE_URL ?? "http://localhost:8080";
    return draftOutreach(deps(tenant), { ...b, company: tenant.name, objectUrl: `${publicBase}/object.html?t=${tenant.id}` }, all as unknown as Buyer[], {
      threshold: b.threshold, counselVerified: settings.counselVerifiedCountries ?? [],
    });
  });

  // E3: re-activate past buyers (lawful everywhere: prior relationship). PRD v4.
  app.post("/api/export/reactivate", { preHandler: manager }, async (req) => {
    const b = z.object({
      news: z.string().min(10).max(600), senderName: z.string().min(1), senderAddress: z.string().min(3),
      dormantMonths: z.number().int().min(1).max(120).default(12), maxBatch: z.number().int().min(1).max(100).default(25),
    }).parse(req.body);
    const tenant = tenantOf(req.user!.tenantId);
    const waiting = new Set(store.listApprovals(tenant.id, "pending").filter((a) => a.action.kind === "send_outreach")
      .map((a) => String((a.action.payload.buyer as { id?: string } | undefined)?.id)));
    const past = store.buyers(tenant.id)
      .filter((x) => x.relationship && !["contacted", "objected", "wrong_person"].includes(x.stage) && !waiting.has(x.id))
      .filter((x) => !x.contactEmail || !store.isSuppressed(tenant.id, String(x.contactEmail)));
    const publicBase = process.env.PUBLIC_BASE_URL ?? "http://localhost:8080";
    return draftReactivation(deps(tenant), { ...b, company: tenant.name, objectUrl: `${publicBase}/object.html?t=${tenant.id}` }, past as unknown as PastBuyer[]);
  });

  app.post("/api/export/reply", { preHandler: staff }, async (req) => {
    const b = z.object({ buyerId: z.string(), text: z.string().min(1) }).parse(req.body);
    const tid = req.user!.tenantId;
    const buyer = store.buyers(tid).find((x) => x.id === b.buyerId);
    store.addMessage({ tenantId: tid, conversationId: `buyer:${b.buyerId}`, channel: "email", direction: "in", author: "contact", text: b.text });
    type Cls = NonNullable<ReturnType<typeof classifyReplyRules>>;
    let cls: Cls | null = classifyReplyRules(b.text);
    if (!cls) {
      const run = new AgentRun(tenantOf(tid), store, models, executor, "export:reply_classify");
      const r = await run.llm({ task: "classify", dataClass: "business", language: "en" }, [
        { role: "system", content: "Classify this B2B reply as one word: interested, send_catalogue, wrong_person, not_now, unsubscribe, other." },
        { role: "user", content: b.text },
      ]);
      const w = r.text.trim().toLowerCase();
      cls = ((["interested", "send_catalogue", "wrong_person", "not_now", "unsubscribe"] as const).find((x) => w.includes(x)) ?? "other") as Cls;
      run.finish({ cls });
    }
    if (cls === "unsubscribe" && buyer?.contactEmail) store.suppress(tid, String(buyer.contactEmail), "objection");
    const stage = { interested: "replied_interested", send_catalogue: "replied_catalogue", wrong_person: "wrong_person", not_now: "not_now", unsubscribe: "objected", other: "replied" }[cls!];
    store.setBuyerScore(tid, b.buyerId, Number(buyer?.fitScore ?? 0), stage);
    if (cls === "interested") store.createHandover({ tenantId: tid, conversationId: `buyer:${b.buyerId}`, reason: "buyer_interested", summary: `${buyer?.company} replied: interested. Book a call.`, urgent: false });
    return { classification: cls, stage };
  });

  app.post("/api/export/check", { preHandler: viewer }, async (req) => {
    const b = z.object({ country: z.string().length(2), recipientType: z.enum(["company_generic", "named_person", "sole_trader"]), channel: z.enum(["email", "linkedin_assisted", "phone", "partner_intro"]), hasPriorRelationship: z.boolean().default(false) }).parse(req.body);
    const settings = store.tenantSettings(req.user!.tenantId) as { counselVerifiedCountries?: string[] };
    return checkOutbound({ ...b, requestedChannel: b.channel, suppressed: false, counselVerified: settings.counselVerifiedCountries ?? [] });
  });

  /** Public objection endpoint used by the Art. 14 link (no auth). */
  app.post("/api/public/:tenantId/object", async (req) => {
    const { tenantId } = req.params as { tenantId: string };
    const b = z.object({ contact: z.string().min(3).max(200), request: z.enum(["object", "erase", "access"]).default("object") }).parse(req.body);
    tenantOf(tenantId);
    if (b.request === "erase") return { ok: true, ...store.eraseContact(tenantId, b.contact) };
    store.suppress(tenantId, b.contact, b.request === "access" ? "access_request" : "objection");
    if (b.request === "access") store.createHandover({ tenantId, conversationId: `dsar:${b.contact}`, reason: "data_access_request", summary: `GDPR access request from ${b.contact}. Reply within 1 month.`, urgent: true });
    return { ok: true };
  });

  // ---------- platform info
  app.get("/api/platform/models", async () => ({
    catalogue: CATALOGUE.map(({ id, label, region, tier, dataClasses, source }) => ({ id, label, region, tier, dataClasses, source })),
    configured: models.configuredSources(),
    examples: {
      healthConversation: route({ task: "converse", dataClass: "health", language: "pt-PT" }).reason,
      exportWriting: route({ task: "write_persuasive", dataClass: "business", language: "fr" }).reason,
    },
  }));
  app.get("/api/platform/countries", async () => Object.values(COUNTRY_RULES));

  app.put("/api/settings/counsel-verified", { preHandler: owner }, async (req) => {
    const b = z.object({ countries: z.array(z.string().length(2)) }).parse(req.body);
    const s = store.tenantSettings(req.user!.tenantId);
    s.counselVerifiedCountries = b.countries.map((c) => c.toUpperCase());
    store.db.prepare("UPDATE tenants SET settings = ? WHERE id = ?").run(JSON.stringify(s), req.user!.tenantId);
    return s;
  });

  return app;
}
