import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryStore, MockAdapter, ModelClient, type Tenant, type ProposedAction } from "@urgesales/engine";
import {
  handlePatientMessage, extractBookingFields, scheduleReminders, shouldSend, parseReminderReply, pickFromWaitlist,
  draftOutreach, preScore, classifyReplyRules, followUpDue, handleEnquiry, qualifyRules,
} from "../src/index.ts";

function setup(pack: "health" | "export", preset: Tenant["approvalPolicy"]["preset"] = "auto_within_limits", responder?: (m: { content: string }[]) => string) {
  const store = new MemoryStore();
  const tenant: Tenant = {
    id: "t1", name: pack === "health" ? "Clínica Sorriso" : "Móveis Ferreira", pack, plan: "pilot", locale: "pt-PT",
    dataClassCeiling: pack === "health" ? "health" : "personal",
    approvalPolicy: { preset, dailySendCap: 100, maxDiscountPct: 5 }, monthlyAiBudgetEur: 50,
  };
  store.tenants.set(tenant.id, tenant);
  store.knowledge.push(
    { id: "k1", tenantId: "t1", kind: "hours", question: "Horário", content: "Abrimos de segunda a sexta das 9h às 19h e ao sábado das 9h às 13h.", approved: true },
    { id: "k2", tenantId: "t1", kind: "policy", question: "Seguros e subsistemas aceites", content: "Aceitamos Médis, Multicare e ADSE.", approved: true },
  );
  const executed: ProposedAction[] = [];
  const models = new ModelClient({ mock: new MockAdapter(responder ? (m) => responder(m) : undefined) });
  const executor = async (a: ProposedAction): Promise<Record<string, unknown>> => { executed.push(a); return { ok: true }; };
  return { store, tenant, models, executor, executed };
}

test("H1: first message gets AI disclosure; emergency gets 112 and urgent handover, no model call", async () => {
  const d = setup("health");
  const r = await handlePatientMessage(d, { conversationId: "c1", channel: "whatsapp", from: "+351912345678", text: "Olá, tenho uma dor forte no peito" });
  assert.equal(r.outcome, "emergency");
  assert.match(r.replies[0]!, /assistente virtual/);
  assert.match(r.replies[1]!, /112/);
  assert.equal(d.store.handovers[0]?.urgent, true);
  assert.equal(d.store.audits.filter((a) => a.type === "model_call").length, 0);
});

test("H1: clinical question -> fixed redirect + handover", async () => {
  const d = setup("health");
  const r = await handlePatientMessage(d, { conversationId: "c2", channel: "web", from: "x", text: "Devo tomar antibiótico depois do implante?" });
  assert.equal(r.outcome, "clinical_handover");
  assert.match(r.replies.at(-1)!, /médico/);
});

test("H1: booking collects only the 4 fields across turns, then books", async () => {
  const d = setup("health");
  const a = await handlePatientMessage(d, { conversationId: "c3", channel: "whatsapp", from: "x", text: "Bom dia, queria marcar uma consulta de limpeza" });
  assert.equal(a.outcome, "booking_in_progress");
  assert.match(a.replies.at(-1)!, /nome/);
  const b = await handlePatientMessage(d, { conversationId: "c3", channel: "whatsapp", from: "x", text: "Chamo-me Ana Costa, 912 345 678, quinta de manhã" });
  assert.equal(b.outcome, "booked");
  assert.equal(d.executed[0]?.kind, "book_appointment");
  assert.deepEqual(Object.keys(d.executed[0]!.payload).sort(), ["appointmentType", "contact", "conversationId", "name", "phone", "preferredTime"]);
});

test("H1: after a booking is confirmed, follow-up questions are not new bookings", async () => {
  const d = setup("health", "auto_within_limits", () => "Ao sábado abrimos das 9h às 13h.");
  d.executor = async (a) => { d.executed.push(a); return { confirmation: "Marcação registada: limpeza, quinta-feira." }; };
  await handlePatientMessage(d, { conversationId: "c9", channel: "whatsapp", from: "x", text: "Queria marcar limpeza. Chamo-me Ana Costa, 912 345 678, quinta de manhã" });
  const r = await handlePatientMessage(d, { conversationId: "c9", channel: "whatsapp", from: "x", text: "Qual é o horário ao sábado?" });
  assert.equal(r.outcome, "answered");
  assert.equal(d.executed.filter((a) => a.kind === "book_appointment").length, 1);
});

test("H1: booking under approve_everything becomes a pending approval", async () => {
  const d = setup("health", "approve_everything");
  await handlePatientMessage(d, { conversationId: "c4", channel: "whatsapp", from: "x", text: "Queria marcar check-up. Chamo-me Rui Silva, 913 222 111, sexta às 10h" });
  assert.equal(d.store.approvals.length, 1);
  assert.equal(d.executed.length, 0);
});

test("H1: FAQ answered from approved knowledge via an EU health model", async () => {
  const d = setup("health", "auto_within_limits", () => "Ao sábado abrimos das 9h às 13h.");
  const r = await handlePatientMessage(d, { conversationId: "c5", channel: "web", from: "x", text: "Qual é o horário ao sábado?" });
  assert.equal(r.outcome, "answered");
  const call = d.store.audits.find((a) => a.type === "model_call")!;
  assert.equal(call.detail.dataClass, "health");
  assert.match(String(call.detail.model), /mistral|open-weights/);
});

test("H1: unknown question -> handover, model output with medical advice is blocked", async () => {
  const d = setup("health");
  const r1 = await handlePatientMessage(d, { conversationId: "c6", channel: "web", from: "x", text: "Têm estacionamento para bicicletas?" });
  assert.equal(r1.outcome, "handover");
  const d2 = setup("health", "auto_within_limits", () => "Recomendo que tome ibuprofeno antes.");
  const r2 = await handlePatientMessage(d2, { conversationId: "c7", channel: "web", from: "x", text: "Que seguros aceitam?" });
  assert.equal(r2.outcome, "handover");
});

test("H1: English patient gets English disclosure", async () => {
  const d = setup("health");
  const r = await handlePatientMessage(d, { conversationId: "c8", channel: "whatsapp", from: "x", text: "Hello, I would like to book an appointment" });
  assert.match(r.replies[0]!, /virtual assistant/);
  assert.match(r.replies[1]!, /To book, I need/);
});

test("booking field extraction", () => {
  const f = extractBookingFields("O meu nome é Maria João Santos, +351 961 111 222, para branqueamento amanhã à tarde");
  assert.equal(f.name, "Maria João Santos");
  assert.equal(f.phone, "+351961111222");
  assert.equal(f.appointmentType, "branqueamento");
  assert.ok(f.preferredTime);
});

test("H2: reminders, confirmation skips 24h, cancel stops all, waitlist FIFO", () => {
  const appt = { id: "a1", tenantId: "t1", patientName: "Ana", phone: "+351912345678", type: "limpeza", at: new Date(Date.now() + 72 * 3600_000), status: "booked" as const, language: "pt-PT" as const, whatsappOptIn: true };
  const rs = scheduleReminders(appt);
  assert.deepEqual(rs.map((r) => r.kind), ["confirm_48h", "remind_24h", "remind_3h"]);
  assert.equal(rs[0]!.template, "appt_confirm_48h_pt_pt");
  assert.equal(shouldSend(rs[1]!, { ...appt, status: "confirmed" }), false);
  assert.equal(shouldSend(rs[2]!, { ...appt, status: "confirmed" }), true);
  assert.equal(scheduleReminders({ ...appt, status: "cancelled" }).length, 0);
  assert.equal(parseReminderReply("Sim, confirmo"), "confirm");
  assert.equal(parseReminderReply("Preciso de remarcar"), "change");
  const w = pickFromWaitlist(appt, [
    { id: "w2", patientName: "B", phone: "", type: "limpeza", addedAt: new Date("2026-10-02") },
    { id: "w1", patientName: "A", phone: "", type: "limpeza", addedAt: new Date("2026-10-01") },
    { id: "w0", patientName: "C", phone: "", type: "implante", addedAt: new Date("2026-09-01") },
  ]);
  assert.equal(w?.id, "w1");
});

const brief = {
  company: "Móveis Ferreira", products: "solid oak dining tables and chairs, contemporary furniture",
  targetCountries: ["FR", "DE", "GB"], senderName: "Rui Ferreira", senderAddress: "Paços de Ferreira, Portugal",
  objectUrl: "https://urgesales.com/o/abc", excludeDistributors: ["Maison Bois"],
};

test("E1: scoring explains reasons and excludes existing distributors", () => {
  const s = preScore(brief, { id: "b1", company: "Maison Bois SARL", country: "FR", recipientType: "company_generic", source: "x", description: "furniture importer of oak tables" });
  assert.equal(s.fitScore, 0);
  const t = preScore(brief, { id: "b2", company: "Casa Nord", country: "FR", recipientType: "named_person", contactName: "Claire", source: "x", description: "Importer and distributor of contemporary furniture, dining tables" });
  assert.ok(t.fitScore >= 80);
});

test("E1: Germany blocked from cold email; France pending approval with Art. 14 notice in FR", async () => {
  const d = setup("export", "auto_within_limits", () => JSON.stringify({ subject: "Tables en chêne massif", body: "Bonjour Claire, ..." }));
  const res = await draftOutreach(d, brief, [
    { id: "fr", company: "Casa Nord", country: "FR", recipientType: "named_person", contactName: "Claire", contactEmail: "claire@casanord.fr", source: "casanord.fr/contact", description: "Importer of contemporary furniture and dining tables" },
    { id: "de", company: "Holz Haus GmbH", country: "DE", recipientType: "named_person", contactName: "Jonas", contactEmail: "jonas@holzhaus.de", source: "holzhaus.de/impressum", description: "Großhandel furniture importer, dining tables" },
  ], { counselVerified: ["FR"] });
  const fr = res.drafts.find((x) => x.buyerId === "fr")!;
  const de = res.drafts.find((x) => x.buyerId === "de")!;
  assert.equal(fr.allowed, true);
  assert.equal(fr.language, "fr");
  assert.match(fr.body, /casanord\.fr\/contact/);
  assert.match(fr.body, /urgesales\.com\/o\/abc/);
  assert.equal(de.allowed, false);
  assert.notEqual(de.channel, "email");
  assert.equal(res.pendingApprovals, 1);
  assert.equal(d.executed.length, 0, "outreach never auto-sends");
});

test("E1: reply classification and follow-up timing", () => {
  assert.equal(classifyReplyRules("Please remove me from your list"), "unsubscribe");
  assert.equal(classifyReplyRules("Could you send your catalogue?"), "send_catalogue");
  assert.equal(classifyReplyRules("Interested, let's schedule a call"), "interested");
  const t = { firstSentAt: new Date(Date.now() - 5 * 86400_000), followUpsSent: 0, replied: false, objected: false };
  assert.equal(followUpDue(t), true);
  assert.equal(followUpDue({ ...t, replied: true }), false);
});

test("E4: inbound qualified, price request gated, hot lead handed over", async () => {
  const d = setup("export", "auto_within_limits", () => "Thank you for your enquiry. Our export team will send a quote. Could we schedule a short call?");
  const q = qualifyRules({ conversationId: "e", channel: "email", from: "buyer@x.fr", country: "France", text: "We need 400 pieces for retail next month, what is the price?" });
  assert.equal(q.score, "hot");
  assert.equal(q.asksPrice, true);
  const r = await handleEnquiry(d, { conversationId: "e1", channel: "email", from: "buyer@x.fr", country: "France", text: "We need 400 pieces for retail next month, what is the price?" });
  assert.equal(r.pendingApprovals.length, 2); // share_price + reply_custom (custom replies need approval)
  assert.equal(d.store.handovers[0]?.reason, "hot_lead");
});

test("E3: dormant past buyers ranked, email allowed even in DE/ES/IT (prior relationship), active customer skipped", async () => {
  const { draftReactivation, reactivationPriority } = await import("../src/index.ts");
  const d = setup("export", "approve_everything");
  const now = new Date("2026-11-04T10:00:00Z");
  const ago = (m: number) => new Date(now.getTime() - m * 30.44 * 86_400_000).toISOString();
  const buyers = [
    { id: "a", company: "Bois SAS", country: "FR", contactName: "Sophie L", contactEmail: "s@bois.example", recipientType: "named_person" as const, relationship: "past_customer" as const, lastOrderAt: ago(20), totalOrders: 6, source: "crm" },
    { id: "b", company: "Eichenhaus", country: "DE", contactName: "Markus B", contactEmail: "m@eiche.example", recipientType: "named_person" as const, relationship: "past_customer" as const, lastOrderAt: ago(15), totalOrders: 3, source: "crm" },
    { id: "c", company: "Active Ltd", country: "GB", contactEmail: "x@active.example", recipientType: "company_generic" as const, relationship: "customer" as const, lastOrderAt: ago(2), totalOrders: 8, source: "crm" },
    { id: "e", company: "NoMail SL", country: "ES", recipientType: "company_generic" as const, relationship: "fair_contact" as const, lastOrderAt: ago(13), source: "fair" },
  ];
  assert.ok(reactivationPriority(buyers[0]!, 12, now).priority > reactivationPriority(buyers[1]!, 12, now).priority);
  const r = await draftReactivation(d, { company: "Móveis Ferreira", senderName: "Rui", senderAddress: "Paços de Ferreira", objectUrl: "https://x/o", news: "New walnut collection, FSC certified." }, buyers, now);
  assert.equal(r.dormant, 3);
  assert.equal(r.pendingApprovals, 2, "FR + DE go to approval (DE allowed via existing relationship)");
  const de = r.drafts.find((x) => x.buyerId === "b")!;
  assert.equal(de.allowed, true);
  assert.equal(de.language, "de");
  assert.match(de.complianceNotes.join(" "), /narrow/);
  assert.equal(r.drafts.find((x) => x.buyerId === "e")!.allowed, false, "no email on file");
  assert.ok(r.notYetDormant.some((x) => x.id === "c"));
  assert.match(de.body, /Keine weiteren Nachrichten/);
});

test("E3: fair contacts / quote-only in DE, ES, IT are NOT emailed (exception covers past customers only)", async () => {
  const { draftReactivation } = await import("../src/index.ts");
  const d = setup("export", "approve_everything");
  const now = new Date("2026-11-04T10:00:00Z");
  const old = new Date(now.getTime() - 14 * 30.44 * 86_400_000).toISOString();
  const r = await draftReactivation(d, { company: "M", senderName: "R", senderAddress: "PT", objectUrl: "u", news: "New collection out now." }, [
    { id: "es", company: "Casa", country: "ES", contactName: "Lucía G", contactEmail: "l@c.example", recipientType: "named_person", relationship: "quote_no_order", lastOrderAt: old, source: "quote" },
    { id: "fr", company: "Salon", country: "FR", contactName: "Luc M", contactEmail: "l@s.example", recipientType: "named_person", relationship: "fair_contact", lastOrderAt: old, source: "fair" },
  ], now);
  const es = r.drafts.find((x) => x.buyerId === "es")!;
  assert.equal(es.allowed, false);
  assert.match(es.complianceNotes.join(" "), /not a past customer/);
  assert.doesNotMatch(es.body, /trabajado juntos/, "must not claim a past order");
  assert.match(es.body, /presupuesto/);
  assert.equal(r.drafts.find((x) => x.buyerId === "fr")!.allowed, true);
});
