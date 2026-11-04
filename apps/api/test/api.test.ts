import { test } from "node:test";
import assert from "node:assert/strict";
import { MockAdapter, ModelClient } from "@urgesales/engine";
import { buildApp } from "../src/app.ts";
import { SqliteStore } from "../src/db.ts";
import { hashPassword } from "../src/auth.ts";

process.env.NODE_ENV = "test";

async function boot() {
  const store = new SqliteStore(":memory:");
  const models = new ModelClient({ mock: new MockAdapter(() => "Abrimos ao sábado das 9h às 13h.") });
  const app = buildApp(store, models);
  await app.ready();
  const signup = async (pack: "health" | "export", email: string) => {
    const r = await app.inject({ method: "POST", url: "/api/auth/signup", payload: { company: pack === "health" ? "Clínica Teste" : "Fábrica Teste", nif: "503504564", pack, name: "Owner", email, password: "a-strong-password", acceptDpa: true } });
    assert.equal(r.statusCode, 200, r.body);
    const j = r.json() as { token: string; tenant: { id: string } };
    return { h: { authorization: `Bearer ${j.token}` }, tenantId: j.tenant.id };
  };
  return { app, store, signup };
}

test("signup validates NIF and DPA acceptance", async () => {
  const { app } = await boot();
  const bad = await app.inject({ method: "POST", url: "/api/auth/signup", payload: { company: "X Lda", nif: "123456780", pack: "health", name: "A", email: "a@b.pt", password: "a-strong-password", acceptDpa: true } });
  assert.equal(bad.statusCode, 400);
  const noDpa = await app.inject({ method: "POST", url: "/api/auth/signup", payload: { company: "X Lda", pack: "health", name: "A", email: "a@b.pt", password: "a-strong-password", acceptDpa: false } });
  assert.equal(noDpa.statusCode, 400);
});

test("auth required; default policy is approve_everything", async () => {
  const { app, signup } = await boot();
  assert.equal((await app.inject({ method: "GET", url: "/api/approvals" })).statusCode, 401);
  const { h } = await signup("health", "o@clinic.pt");
  const me = (await app.inject({ method: "GET", url: "/api/me", headers: h })).json() as { tenant: { approvalPolicy: { preset: string } } };
  assert.equal(me.tenant.approvalPolicy.preset, "approve_everything");
});

test("health widget: FAQ goes to approval inbox, approve sends it and logs audit", async () => {
  const { app, signup } = await boot();
  const { h, tenantId } = await signup("health", "o2@clinic.pt");
  await app.inject({ method: "POST", url: "/api/knowledge", headers: h, payload: { kind: "hours", question: "Horário sábado", content: "Ao sábado abrimos das 9h às 13h.", approved: true } });

  const chat = await app.inject({ method: "POST", url: `/api/public/${tenantId}/chat`, payload: { conversationId: "visitor-12345", text: "Qual o horário ao sábado?" } });
  assert.equal(chat.json().outcome, "pending_approval");

  const list = (await app.inject({ method: "GET", url: "/api/approvals", headers: h })).json() as { id: string }[];
  assert.equal(list.length, 1);
  const dec = await app.inject({ method: "POST", url: `/api/approvals/${list[0]!.id}/decide`, headers: h, payload: { decision: "approve" } });
  assert.equal(dec.json().status, "approved");

  const conv = (await app.inject({ method: "GET", url: "/api/conversations/web:visitor-12345", headers: h })).json() as { author: string; text: string }[];
  assert.ok(conv.some((m) => m.author === "agent" && /sábado/.test(m.text)));
  const audit = (await app.inject({ method: "GET", url: "/api/audit", headers: h })).json() as { type: string }[];
  assert.ok(audit.some((a) => a.type === "model_call"));
  assert.ok(audit.some((a) => a.type === "approval"));
});

test("health widget: emergency message is redirected without approval", async () => {
  const { app, signup } = await boot();
  const { h, tenantId } = await signup("health", "o3@clinic.pt");
  const r = (await app.inject({ method: "POST", url: `/api/public/${tenantId}/chat`, payload: { conversationId: "visitor-99999", text: "Estou com falta de ar e dor no peito" } })).json() as { replies: string[]; outcome: string };
  assert.equal(r.outcome, "emergency");
  assert.ok(r.replies.some((x) => x.includes("112")));
  const ho = (await app.inject({ method: "GET", url: "/api/handovers", headers: h })).json() as { urgent: boolean }[];
  assert.equal(ho[0]?.urgent, true);
});

test("export: import, score, campaign respects country rules, objection suppresses", async () => {
  const { app, signup, store } = await boot();
  const { h, tenantId } = await signup("export", "o@fab.pt");
  await app.inject({ method: "PUT", url: "/api/settings/counsel-verified", headers: h, payload: { countries: ["FR"] } });
  await app.inject({ method: "POST", url: "/api/buyers/import", headers: h, payload: { buyers: [
    { company: "Maison Chêne", country: "FR", contactName: "Claire", contactEmail: "claire@mc.example", recipientType: "named_person", source: "mc.example/contact", description: "Importer of oak dining tables and contemporary furniture" },
    { company: "Holz GmbH", country: "DE", contactName: "Jonas", contactEmail: "jonas@holz.example", recipientType: "named_person", source: "holz.example", description: "Importer of oak dining tables and furniture" },
  ] } });
  const brief = { products: "oak dining tables, contemporary furniture", targetCountries: ["FR", "DE"], senderName: "Rui", senderAddress: "Paços de Ferreira, Portugal" };
  const scored = (await app.inject({ method: "POST", url: "/api/export/score", headers: h, payload: brief })).json() as { fitScore: number }[];
  assert.ok(scored.every((s) => s.fitScore >= 60));

  const camp = (await app.inject({ method: "POST", url: "/api/export/campaign", headers: h, payload: brief })).json() as { drafts: { allowed: boolean; buyerId: string }[]; pendingApprovals: number; blockedByCompliance: number };
  assert.equal(camp.pendingApprovals, 1);
  assert.equal(camp.blockedByCompliance, 1);
  const again = (await app.inject({ method: "POST", url: "/api/export/campaign", headers: h, payload: brief })).json() as { pendingApprovals: number };
  assert.equal(again.pendingApprovals, 0, "no duplicate approvals on re-run");

  const ob = await app.inject({ method: "POST", url: `/api/public/${tenantId}/object`, payload: { contact: "claire@mc.example" } });
  assert.equal(ob.statusCode, 200);
  assert.equal(store.isSuppressed(tenantId, "Claire@MC.example"), true);
});

test("export: buyer reply 'unsubscribe' suppresses, 'interested' creates handover", async () => {
  const { app, signup, store } = await boot();
  const { h, tenantId } = await signup("export", "o2@fab.pt");
  await app.inject({ method: "POST", url: "/api/buyers/import", headers: h, payload: { buyers: [
    { company: "A", country: "GB", contactEmail: "a@a.example", source: "a.example" },
    { company: "B", country: "GB", contactEmail: "b@b.example", source: "b.example" },
  ] } });
  const [a, b] = store.buyers(tenantId);
  const r1 = (await app.inject({ method: "POST", url: "/api/export/reply", headers: h, payload: { buyerId: a!.id, text: "Please unsubscribe me" } })).json() as { classification: string };
  assert.equal(r1.classification, "unsubscribe");
  assert.equal(store.isSuppressed(tenantId, a!.contactEmail as string), true);
  await app.inject({ method: "POST", url: "/api/export/reply", headers: h, payload: { buyerId: b!.id, text: "Interested, let's schedule a call" } });
  const ho = (await app.inject({ method: "GET", url: "/api/handovers", headers: h })).json() as { reason: string }[];
  assert.equal(ho[0]?.reason, "buyer_interested");
});

test("viewer cannot change policy", async () => {
  const { app, signup, store } = await boot();
  const { tenantId } = await signup("health", "o4@clinic.pt");
  store.createUser({ tenantId, email: "v@clinic.pt", name: "V", role: "viewer", passwordHash: (await import("../src/auth.ts")).hashPassword("viewer-password") });
  const login = (await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "v@clinic.pt", password: "viewer-password" } })).json() as { token: string };
  const r = await app.inject({ method: "PUT", url: "/api/policy", headers: { authorization: `Bearer ${login.token}` }, payload: { preset: "auto_within_limits", dailySendCap: 10, maxDiscountPct: 0 } });
  assert.equal(r.statusCode, 403);
});

test("token issued by one instance works on another (serverless / multi-instance)", async () => {
  const mk = () => {
    const store = new SqliteStore(":memory:");
    // both instances have the same seeded user, like the auto-seeded demo on each container
    store.createTenant({ id: "t1", name: "Clínica", nif: "503504564", pack: "health", plan: "clinic", locale: "pt-PT", dataClassCeiling: "health",
      approvalPolicy: { preset: "approve_everything", dailySendCap: 10, maxDiscountPct: 0 }, monthlyAiBudgetEur: 15, settings: {} });
    store.createUser({ id: "u1", tenantId: "t1", email: "a@clinic.pt", name: "A", role: "owner", passwordHash: hashPassword("pw-123456789") });
    return buildApp(store, new ModelClient({ mock: new MockAdapter(() => "ok") }));
  };
  const a = mk(), b = mk();
  await a.ready(); await b.ready();
  const login = (await a.inject({ method: "POST", url: "/api/auth/login", payload: { email: "a@clinic.pt", password: "pw-123456789" } })).json() as { token: string };
  const h = { authorization: `Bearer ${login.token}` };
  assert.equal((await b.inject({ method: "GET", url: "/api/approvals", headers: h })).statusCode, 200);
  assert.equal((await b.inject({ method: "GET", url: "/api/handovers", headers: h })).statusCode, 200);
  const tampered = { authorization: `Bearer ${login.token.slice(0, -2)}xx` };
  assert.equal((await b.inject({ method: "GET", url: "/api/me", headers: tampered })).statusCode, 401);
  await b.inject({ method: "POST", url: "/api/auth/logout", headers: h });
  assert.equal((await b.inject({ method: "GET", url: "/api/me", headers: h })).statusCode, 401);
});

test("E3 API: import past buyers, reactivate sends to approval, no duplicates on re-run", async () => {
  const { app, signup } = await boot();
  const { h } = await signup("export", "o@fabrica.pt");
  const old = new Date(Date.now() - 18 * 30.44 * 86_400_000).toISOString().slice(0, 10);
  const imp = await app.inject({ method: "POST", url: "/api/buyers/import", headers: h, payload: { buyers: [
    { company: "Eichenhaus GmbH", country: "DE", contactEmail: "m@eiche.example", recipientType: "named_person", contactName: "Markus", source: "crm", relationship: "past_customer", lastOrderAt: old, totalOrders: 3 },
    { company: "Cold Lead GmbH", country: "DE", contactEmail: "c@cold.example", recipientType: "named_person", source: "web" },
  ] } });
  assert.equal(imp.statusCode, 200, imp.body);
  const brief = { news: "We launched a walnut collection and have capacity for spring.", senderName: "Rui", senderAddress: "Paços de Ferreira" };
  const r = (await app.inject({ method: "POST", url: "/api/export/reactivate", headers: h, payload: brief })).json() as { total: number; pendingApprovals: number };
  assert.equal(r.total, 1, "only buyers with a relationship are included");
  assert.equal(r.pendingApprovals, 1);
  const again = (await app.inject({ method: "POST", url: "/api/export/reactivate", headers: h, payload: brief })).json() as { pendingApprovals: number };
  assert.equal(again.pendingApprovals, 0);
});
