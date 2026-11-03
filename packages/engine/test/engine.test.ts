import { test } from "node:test";
import assert from "node:assert/strict";
import {
  route, RoutingError, CATALOGUE, assertEndpointAllowed, evaluate, checkOutbound, healthSafetyCheck,
  looksLikeMedicalAdvice, maskPII, isValidNIF, nextFollowUp, reminderPlan, isExpired, searchKnowledge,
  type ApprovalPolicy, type ProposedAction,
} from "../src/index.ts";

test("router: health data only goes to EU-native or self-hosted models", () => {
  for (const task of ["converse", "classify", "write_persuasive", "extract"] as const) {
    const d = route({ task, dataClass: "health", language: "pt-PT" });
    for (const m of [d.primary, ...d.fallbacks]) {
      assert.ok(["mistral", "selfhosted"].includes(m.source), `${task} routed health data to ${m.source}`);
    }
  }
});

test("router: every catalogue entry is in an EU region", () => {
  for (const m of CATALOGUE) assert.match(m.region, /eu|europe|sweden|france|germany|spain|italy|west|north/i);
});

test("router: picks a top-tier model for persuasive writing and a fast one for classification", () => {
  assert.equal(route({ task: "write_persuasive", dataClass: "business", language: "en" }).primary.tier, "top");
  assert.equal(route({ task: "classify", dataClass: "business", language: "en" }).primary.tier, "fast");
});

test("router: low budget prefers cheaper models", () => {
  const rich = route({ task: "converse", dataClass: "business", language: "en", budgetLeftEur: 100 }).primary;
  const poor = route({ task: "converse", dataClass: "business", language: "en", budgetLeftEur: 1 }).primary;
  assert.ok(poor.costPerMTokEur <= rich.costPerMTokEur);
});

test("router: single-vendor mode with no health-capable model throws", () => {
  assert.throws(() => route({ task: "converse", dataClass: "health", language: "en", onlySource: "azure_openai" }), RoutingError);
});

test("endpoints: DeepSeek / Moonshot public APIs and non-EU regions are blocked", () => {
  assert.throws(() => assertEndpointAllowed("https://api.deepseek.com/v1/chat/completions", "eu-central"));
  assert.throws(() => assertEndpointAllowed("https://api.moonshot.cn/v1/chat/completions", "eu-central"));
  assert.throws(() => assertEndpointAllowed("https://api.mistral.ai/v1/chat/completions", "us-east-1"));
  assert.doesNotThrow(() => assertEndpointAllowed("https://api.mistral.ai/v1/chat/completions", "eu-west"));
});

const policy = (preset: ApprovalPolicy["preset"]): ApprovalPolicy => ({ preset, dailySendCap: 50, maxDiscountPct: 5 });
const act = (kind: ProposedAction["kind"], extra: Partial<ProposedAction> = {}): ProposedAction =>
  ({ kind, tenantId: "t", channel: "whatsapp", summary: "x", payload: {}, ...extra });

test("approvals: outreach and prices always need approval, even on the loosest preset", () => {
  for (const k of ["send_outreach", "share_price", "update_knowledge"] as const) {
    assert.equal(evaluate(act(k), policy("auto_within_limits"), { sentToday: 0 }).verdict, "needs_approval");
  }
});

test("approvals: auto_faq allows only grounded FAQ answers", () => {
  assert.equal(evaluate(act("reply_faq", { fromApprovedKnowledge: true }), policy("auto_faq"), { sentToday: 0 }).verdict, "allow");
  assert.equal(evaluate(act("reply_faq"), policy("auto_faq"), { sentToday: 0 }).verdict, "needs_approval");
  assert.equal(evaluate(act("book_appointment"), policy("auto_faq"), { sentToday: 0 }).verdict, "needs_approval");
});

test("approvals: discount over limit and daily cap", () => {
  assert.equal(evaluate(act("offer_discount", { discountPct: 10 }), policy("auto_within_limits"), { sentToday: 0 }).verdict, "needs_approval");
  assert.equal(evaluate(act("offer_discount", { discountPct: 3 }), policy("auto_within_limits"), { sentToday: 0 }).verdict, "allow");
  assert.equal(evaluate(act("send_followup"), policy("auto_within_limits"), { sentToday: 50 }).verdict, "deny");
});

test("approvals: expire after 24 h", () => {
  assert.equal(isExpired(new Date(Date.now() - 25 * 3600_000).toISOString()), true);
  assert.equal(isExpired(new Date(Date.now() - 1 * 3600_000).toISOString()), false);
});

test("outbound: no cold email to Germany, Spain, Italy; suggests another channel", () => {
  for (const c of ["DE", "ES", "IT"]) {
    const r = checkOutbound({ country: c, recipientType: "company_generic", requestedChannel: "email", hasPriorRelationship: false, suppressed: false, counselVerified: [c] });
    assert.equal(r.allowed, false);
    assert.notEqual(r.channel, "email");
  }
});

test("outbound: France allowed only after counsel verification, and includes Art. 14 notice", () => {
  const base = { country: "FR", recipientType: "named_person" as const, requestedChannel: "email" as const, hasPriorRelationship: false, suppressed: false };
  assert.equal(checkOutbound(base).allowed, false);
  const ok = checkOutbound({ ...base, counselVerified: ["FR"] });
  assert.equal(ok.allowed, true);
  assert.ok(ok.mustInclude.includes("art14_source_notice"));
});

test("outbound: UK sole traders need consent; fair contacts are fine everywhere", () => {
  assert.equal(checkOutbound({ country: "GB", recipientType: "sole_trader", requestedChannel: "email", hasPriorRelationship: false, suppressed: false, counselVerified: ["GB"] }).allowed, false);
  assert.equal(checkOutbound({ country: "DE", recipientType: "named_person", requestedChannel: "email", hasPriorRelationship: true, suppressed: false }).allowed, true);
});

test("outbound: suppression list always wins", () => {
  assert.equal(checkOutbound({ country: "US", recipientType: "company_generic", requestedChannel: "email", hasPriorRelationship: true, suppressed: true }).allowed, false);
});

test("safety: emergencies get the 112 redirect in PT and EN", () => {
  const pt = healthSafetyCheck("Tenho uma dor forte no peito desde manhã", "pt-PT");
  assert.equal(pt.kind, "emergency");
  if (pt.kind === "emergency") assert.match(pt.reply, /112/);
  assert.equal(healthSafetyCheck("I can't breathe properly", "en").kind, "emergency");
});

test("safety: clinical questions are redirected, admin questions pass", () => {
  assert.equal(healthSafetyCheck("Devo tomar antibiótico depois do implante?", "pt-PT").kind, "clinical");
  assert.equal(healthSafetyCheck("Is it normal that my gum hurts?", "en").kind, "clinical");
  assert.equal(healthSafetyCheck("Qual é o horário ao sábado?", "pt-PT").kind, "ok");
});

test("safety: output filter catches medical advice", () => {
  assert.equal(looksLikeMedicalAdvice("Recomendo que tome ibuprofeno."), true);
  assert.equal(looksLikeMedicalAdvice("Abrimos às 9h ao sábado."), false);
});

test("pii: masks email, PT phone, NIF and IBAN", () => {
  const m = maskPII("ana@clinica.pt 912 345 678 NIF 123456789 PT50 0002 0123 1234 5678 9015 4");
  assert.doesNotMatch(m, /ana@|912 345|123456789|PT50 0002/);
});

test("nif: checksum validation", () => {
  assert.equal(isValidNIF("123456789"), true);
  assert.equal(isValidNIF("123456780"), false);
  assert.equal(isValidNIF("503504564"), true);
});

test("follow-ups: day 4, 9, 16 then stop; stop on reply", () => {
  const start = new Date("2026-11-02T10:00:00Z");
  assert.equal(nextFollowUp(start, 0, false)?.toISOString().slice(0, 10), "2026-11-06");
  assert.equal(nextFollowUp(start, 2, false)?.toISOString().slice(0, 10), "2026-11-18");
  assert.equal(nextFollowUp(start, 3, false), null);
  assert.equal(nextFollowUp(start, 0, true), null);
});

test("reminders: 48h/24h/3h, never in the past", () => {
  const appt = new Date(Date.now() + 30 * 3600_000);
  const plan = reminderPlan(appt);
  assert.deepEqual(plan.map((p) => p.kind), ["remind_24h", "remind_3h"]);
});

test("knowledge: only approved items are searchable, accents folded", () => {
  const items = [
    { id: "1", tenantId: "t", kind: "hours" as const, question: "Horário", content: "Abrimos de segunda a sexta das 9h às 19h e sábado das 9h às 13h.", approved: true },
    { id: "2", tenantId: "t", kind: "price" as const, question: "Preço limpeza", content: "Limpeza custa 45 euros.", approved: false },
  ];
  assert.equal(searchKnowledge(items, "qual o horario de sabado?")[0]?.item.id, "1");
  assert.equal(searchKnowledge(items, "preço da limpeza").length, 0);
});
