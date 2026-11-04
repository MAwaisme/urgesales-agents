import {
  AgentRun, checkOutbound, COUNTRY_RULES, maskPII,
  type Executor, type Language, type ModelClient, type RecipientType, type Store, type Tenant,
} from "@urgesales/engine";

/**
 * Export Pack · E3 Re-activate past buyers (PRD v4, moved into the MVP after the v3 review).
 *
 * Why first: these buyers already know the company (prior relationship), so email is
 * lawful in every target market, including DE / ES / IT where cold email is not.
 * Results come faster (no research, warm reply rates), and the data is the owner's own.
 *
 * Flow: import past customers / fair contacts / unanswered quotes -> find dormant ones ->
 *   rank by value and recency -> write a personal "what's new" message in their language ->
 *   owner approves -> send -> follow-ups day 4 / 9 / 16 -> classify replies (shared with E1).
 */

export type Relationship = "customer" | "past_customer" | "fair_contact" | "quote_no_order";

export interface PastBuyer {
  id: string;
  company: string;
  country: string;
  contactName?: string;
  contactEmail?: string;
  recipientType: RecipientType;
  relationship: Relationship;
  lastOrderAt?: string; // ISO date of last order, quote or meeting
  lastOrderSummary?: string; // e.g. "2 containers oak dining tables"
  totalOrders?: number;
  source: string;
}

export interface ReactivationBrief {
  company: string;
  senderName: string;
  senderAddress: string;
  objectUrl: string;
  /** What is new and worth a message: collection, capacity, certification, fair, price list. */
  news: string;
  /** Buyers quiet for at least this many months are "dormant". */
  dormantMonths?: number;
  /** Max messages in one batch (owner reviews each). */
  maxBatch?: number;
}

export interface ReactivationDraft {
  buyerId: string;
  company: string;
  country: string;
  language: Language;
  priority: number;
  monthsQuiet: number | null;
  reasons: string[];
  subject: string;
  body: string;
  allowed: boolean;
  complianceNotes: string[];
}

const DAY = 86_400_000;

export function monthsSince(iso: string | undefined, now = new Date()): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return Math.floor((now.getTime() - t) / (30.44 * DAY));
}

/** Who to contact first: valuable, once-active customers who went quiet. Explainable score 0–100. */
export function reactivationPriority(b: PastBuyer, dormantMonths = 12, now = new Date()): { priority: number; dormant: boolean; reasons: string[]; monthsQuiet: number | null } {
  const reasons: string[] = [];
  const m = monthsSince(b.lastOrderAt, now);
  const dormant = m === null ? b.relationship !== "customer" : m >= dormantMonths;
  let p = { customer: 45, past_customer: 50, quote_no_order: 30, fair_contact: 25 }[b.relationship];
  reasons.push({ customer: "Existing customer", past_customer: "Past customer", quote_no_order: "Asked for a quote, never ordered", fair_contact: "Met at a trade fair" }[b.relationship]);
  const orders = b.totalOrders ?? 0;
  if (orders >= 5) { p += 25; reasons.push(`${orders} past orders`); }
  else if (orders >= 2) { p += 15; reasons.push(`${orders} past orders`); }
  else if (orders === 1) { p += 5; reasons.push("1 past order"); }
  if (m !== null) {
    if (m >= dormantMonths && m <= 36) { p += 15; reasons.push(`Quiet for ${m} months (still likely to remember you)`); }
    else if (m > 36) { p += 5; reasons.push(`Quiet for ${m} months (may have changed suppliers)`); }
    else reasons.push(`Last activity ${m} months ago (not dormant yet)`);
  }
  if (b.contactName) { p += 5; reasons.push("Named contact known"); }
  return { priority: Math.min(100, p), dormant, reasons, monthsQuiet: m };
}

/** Countries where the existing-customer exception is narrow (similar products, opt-out offered at collection). */
const NARROW_EXCEPTION = new Set(["DE", "ES", "IT", "AT"]);

export async function draftReactivation(
  deps: { tenant: Tenant; store: Store; models: ModelClient; executor: Executor },
  brief: ReactivationBrief,
  buyers: PastBuyer[],
  now = new Date(),
) {
  const run = new AgentRun(deps.tenant, deps.store, deps.models, deps.executor, "export:e3_reactivation");
  const dormantMonths = brief.dormantMonths ?? 12;
  const maxBatch = brief.maxBatch ?? 25;

  const ranked = buyers
    .map((b) => ({ b, ...reactivationPriority(b, dormantMonths, now) }))
    .sort((x, y) => y.priority - x.priority);
  const dormant = ranked.filter((r) => r.dormant);
  const batch = dormant.slice(0, maxBatch);
  run.step("segment", { total: buyers.length, dormant: dormant.length, batch: batch.length, dormantMonths });

  const drafts: ReactivationDraft[] = [];
  const approvals: string[] = [];

  for (const { b, priority, reasons, monthsQuiet } of batch) {
    const rule = COUNTRY_RULES[b.country.toUpperCase()];
    const language: Language = rule?.defaultLanguage ?? "en";
    const check = checkOutbound({
      country: b.country,
      recipientType: b.recipientType,
      requestedChannel: "email",
      hasPriorRelationship: true,
      suppressed: b.contactEmail ? deps.store.isSuppressed(deps.tenant.id, b.contactEmail) : false,
    });
    const notes = [...check.reasons];
    if (!b.contactEmail) notes.push("No email on file: add one or call.");
    const isCustomer = b.relationship === "customer" || b.relationship === "past_customer";
    const narrow = NARROW_EXCEPTION.has(b.country.toUpperCase());
    // In DE / ES / IT the email exception covers people who BOUGHT from you, not fair contacts or quote requests.
    const narrowBlock = narrow && !isCustomer;
    if (narrowBlock) {
      notes.push(`${rule?.name ?? b.country}: not a past customer, so the existing-customer exception does not apply. Call, use LinkedIn (assisted), or ask for consent at the next fair.`);
    } else if (narrow) {
      notes.push(`${rule?.name ?? b.country}: existing-customer exception is narrow. Only offer products similar to what they bought; counsel to confirm.`);
    } else if (!isCustomer) {
      notes.push("Prior contact, not a customer: keep it to the topic they asked about.");
    }
    const allowed = check.allowed && !!b.contactEmail && !narrowBlock;
    run.step("compliance", { buyer: b.id, country: b.country, allowed });

    const res = await run.llm(
      { task: "write_persuasive", dataClass: b.contactName ? "personal" : "business", language },
      [
        {
          role: "system",
          content:
            `You write a short re-activation email from a Portuguese manufacturer to a buyer who knows them. ` +
            `Language: ${language}. Under 110 words. Warm, specific, not pushy. Mention the past relationship ` +
            `in one line, then the one piece of news, then a simple question. ` +
            (NARROW_EXCEPTION.has(b.country.toUpperCase()) ? `Only mention products similar to what they bought before. ` : ``) +
            `No discounts or prices unless given. No emoji. Return JSON {"subject": string, "body": string}. No signature.`,
        },
        {
          role: "user",
          content: JSON.stringify({
            seller: brief.company,
            news: brief.news,
            buyer: { company: b.company, contactName: b.contactName, relationship: b.relationship, lastOrder: b.lastOrderSummary, monthsQuiet },
          }),
        },
      ],
      { json: true },
    );

    let subject = fallbackSubject(language, brief.company);
    let body = fallbackBody(language, b, brief);
    try {
      const j = JSON.parse(res.text) as { subject?: string; body?: string };
      if (j.subject && j.body) { subject = j.subject; body = j.body; }
    } catch { /* mock / non-JSON: use the template */ }

    const footer = `${brief.senderName} · ${brief.company} · ${brief.senderAddress}\n\n${OPT_OUT[language] ?? OPT_OUT.en} ${brief.objectUrl}`;
    const draft: ReactivationDraft = {
      buyerId: b.id, company: b.company, country: b.country, language, priority, monthsQuiet, reasons,
      subject, body: `${body.trim()}\n\n--\n${footer}`, allowed, complianceNotes: notes,
    };
    drafts.push(draft);

    if (allowed) {
      const out = await run.propose({
        kind: "send_outreach",
        tenantId: deps.tenant.id,
        channel: "email",
        summary: `Re-activation: ${b.company} (${b.country}), priority ${priority}: ${maskPII(subject)}`,
        payload: { buyer: b, draft, workflow: "E3" },
      });
      if (out.status === "pending_approval") approvals.push(out.approval.id);
    }
  }

  return run.finish({
    total: buyers.length,
    dormant: dormant.length,
    drafted: drafts.length,
    pendingApprovals: approvals.length,
    blocked: drafts.filter((d) => !d.allowed).length,
    drafts,
    notYetDormant: ranked.filter((r) => !r.dormant).map((r) => ({ id: r.b.id, company: r.b.company, monthsQuiet: r.monthsQuiet })),
  });
}

const OPT_OUT: Partial<Record<Language, string>> & { en: string } = {
  en: "Prefer not to hear from us?",
  "pt-PT": "Não quer receber mais mensagens?",
  fr: "Vous ne souhaitez plus recevoir nos messages ?",
  de: "Keine weiteren Nachrichten erwünscht?",
  es: "¿Prefiere no recibir más mensajes?",
  it: "Preferisce non ricevere altri messaggi?",
};

function fallbackSubject(lang: Language, company: string): string {
  return ({
    "pt-PT": `Novidades da ${company}`, fr: `Des nouvelles de ${company}`, de: `Neues von ${company}`,
    es: `Novedades de ${company}`, it: `Novità da ${company}`,
  } as Partial<Record<Language, string>>)[lang] ?? `News from ${company}`;
}

function fallbackBody(lang: Language, b: PastBuyer, brief: ReactivationBrief): string {
  const name = b.contactName?.split(" ")[0];
  const last = b.lastOrderSummary ? ` (${b.lastOrderSummary})` : "";
  const kind = b.relationship === "fair_contact" ? "fair" : b.relationship === "quote_no_order" ? "quote" : "customer";
  const T: Record<string, { hi: (n?: string) => string; customer: string; fair: string; quote: string; ask: string }> = {
    "pt-PT": { hi: (n) => (n ? `Olá ${n},` : "Olá,"), customer: `Já trabalhámos juntos${last} e lembrei-me de si.`, fair: `Conhecemo-nos numa feira${last}.`, quote: `Há algum tempo pediu-nos um orçamento${last}.`, ask: "Faz sentido enviarmos o catálogo atualizado ou falarmos 15 minutos?" },
    fr: { hi: (n) => (n ? `Bonjour ${n},` : "Bonjour,"), customer: `Nous avons déjà travaillé ensemble${last}.`, fair: `Nous nous sommes rencontrés lors d'un salon${last}.`, quote: `Vous nous aviez demandé un devis${last}.`, ask: "Souhaitez-vous recevoir le catalogue à jour ou en parler 15 minutes ?" },
    de: { hi: (n) => (n ? `Guten Tag ${n},` : "Guten Tag,"), customer: `wir haben bereits zusammengearbeitet${last}.`, fair: `wir haben uns auf einer Messe kennengelernt${last}.`, quote: `Sie hatten bei uns ein Angebot angefragt${last}.`, ask: "Sollen wir Ihnen den aktuellen Katalog schicken oder kurz telefonieren?" },
    es: { hi: (n) => (n ? `Hola ${n},` : "Hola,"), customer: `Ya hemos trabajado juntos${last}.`, fair: `Nos conocimos en una feria${last}.`, quote: `Hace un tiempo nos pidió un presupuesto${last}.`, ask: "¿Le enviamos el catálogo actualizado o hablamos 15 minutos?" },
    it: { hi: (n) => (n ? `Buongiorno ${n},` : "Buongiorno,"), customer: `abbiamo già lavorato insieme${last}.`, fair: `ci siamo conosciuti a una fiera${last}.`, quote: `tempo fa ci aveva chiesto un preventivo${last}.`, ask: "Le inviamo il catalogo aggiornato o ci sentiamo 15 minuti?" },
    en: { hi: (n) => (n ? `Hi ${n},` : "Hello,"), customer: `We worked together before${last}.`, fair: `We met at a trade fair${last}.`, quote: `A while ago you asked us for a quote${last}.`, ask: "Shall I send the updated catalogue, or would a 15-minute call be useful?" },
  };
  const t = T[lang] ?? T.en!;
  return `${t.hi(name)}\n\n${t[kind]} ${brief.news}\n\n${t.ask}`;
}
