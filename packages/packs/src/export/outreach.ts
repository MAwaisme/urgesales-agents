import {
  AgentRun, art14Notice, checkOutbound, COUNTRY_RULES, maskPII, nextFollowUp,
  type Channel, type Executor, type Language, type ModelClient, type RecipientType, type Store, type Tenant,
} from "@urgesales/engine";

/**
 * Export Pack · E1 Find and contact new foreign buyers (PRD v3, section 08).
 *
 * MVP scope: buyers are imported (CSV / licensed provider export), then
 *   research & score -> choose channel per country -> write first message ->
 *   owner approves batch -> send -> follow-ups on day 4, 9, 16 -> classify replies.
 * Automated buyer *discovery* (Buyer Finder) is phase 2.
 */

export interface ExportBrief {
  company: string;
  products: string;
  targetCountries: string[];
  minOrder?: string;
  certifications?: string[];
  excludeDistributors?: string[];
  senderName: string;
  senderAddress: string;
  objectUrl: string;
}

export interface Buyer {
  id: string;
  company: string;
  country: string;
  website?: string;
  contactName?: string;
  contactEmail?: string;
  recipientType: RecipientType;
  description?: string;
  source: string;
  hasPriorRelationship?: boolean;
}

export interface ScoredBuyer extends Buyer {
  fitScore: number;
  fitReasons: string[];
}

export interface OutreachDraft {
  buyerId: string;
  channel: Channel;
  language: Language;
  subject: string;
  body: string;
  allowed: boolean;
  complianceNotes: string[];
}

/** Rule-based pre-score (cheap, explainable). The model refines reasons only. */
export function preScore(brief: ExportBrief, b: Buyer): ScoredBuyer {
  const reasons: string[] = [];
  let score = 40;
  const productWords = brief.products.toLowerCase().split(/[^a-zà-ÿ]+/).filter((w) => w.length > 3);
  const desc = (b.description ?? "").toLowerCase();
  const matches = productWords.filter((w) => desc.includes(w));
  if (matches.length) {
    score += Math.min(30, matches.length * 10);
    reasons.push(`Sells related products (${matches.slice(0, 3).join(", ")})`);
  }
  if (/\b(importer|import|distribut|wholesale|grossiste|großhandel|mayorista|retail chain)\b/i.test(desc)) {
    score += 15;
    reasons.push("Importer / distributor / wholesaler profile");
  }
  if (brief.targetCountries.map((c) => c.toUpperCase()).includes(b.country.toUpperCase())) {
    score += 10;
    reasons.push(`In target country ${b.country}`);
  }
  if (b.contactName) {
    score += 5;
    reasons.push("Named decision-maker known");
  }
  if (brief.excludeDistributors?.some((x) => b.company.toLowerCase().includes(x.toLowerCase()))) {
    score = 0;
    reasons.push("Excluded: existing distributor");
  }
  return { ...b, fitScore: Math.min(100, score), fitReasons: reasons };
}

export async function draftOutreach(
  deps: { tenant: Tenant; store: Store; models: ModelClient; executor: Executor },
  brief: ExportBrief,
  buyers: Buyer[],
  opts: { threshold?: number; counselVerified?: string[] } = {},
) {
  const run = new AgentRun(deps.tenant, deps.store, deps.models, deps.executor, "export:e1_batch");
  const threshold = opts.threshold ?? 60;

  run.step("score", { buyers: buyers.length });
  const scored = buyers.map((b) => preScore(brief, b)).sort((a, b) => b.fitScore - a.fitScore);
  const selected = scored.filter((b) => b.fitScore >= threshold);

  const drafts: OutreachDraft[] = [];
  const approvals: string[] = [];

  for (const b of selected) {
    const rule = COUNTRY_RULES[b.country.toUpperCase()];
    const language: Language = rule?.defaultLanguage === "pt-PT" ? "pt-PT" : rule?.defaultLanguage ?? "en";
    const check = checkOutbound({
      country: b.country,
      recipientType: b.recipientType,
      requestedChannel: "email",
      hasPriorRelationship: !!b.hasPriorRelationship,
      suppressed: b.contactEmail ? deps.store.isSuppressed(deps.tenant.id, b.contactEmail) : false,
      counselVerified: opts.counselVerified,
    });
    run.step("compliance", { buyer: b.id, country: b.country, allowed: check.allowed, channel: check.channel });

    const res = await run.llm(
      { task: "write_persuasive", dataClass: b.contactName ? "personal" : "business", language },
      [
        {
          role: "system",
          content:
            `You write first-contact B2B messages for a Portuguese manufacturer to a foreign buyer. ` +
            `Language: ${language}. Under 120 words. One specific reason this buyer fits. ` +
            `No hype, no false claims, no emoji, no attachments promised unless listed. ` +
            `Return JSON {"subject": string, "body": string}. Do NOT add a signature or legal notice; they are appended.`,
        },
        {
          role: "user",
          content: JSON.stringify({
            seller: { company: brief.company, products: brief.products, minOrder: brief.minOrder, certifications: brief.certifications },
            buyer: { company: b.company, country: b.country, contactName: b.contactName, about: b.description, fitReasons: b.fitReasons },
            channel: check.channel,
          }),
        },
      ],
      { json: true },
    );

    let subject = `${brief.company} × ${b.company}`;
    let body = res.text;
    try {
      const j = JSON.parse(res.text) as { subject?: string; body?: string };
      subject = j.subject ?? subject;
      body = j.body ?? body;
    } catch {
      /* mock or non-JSON reply: keep raw text */
    }

    // Required elements: sender identity, Art. 14 notice, objection link (PRD 12–13).
    const footer = [
      `${brief.senderName} · ${brief.company} · ${brief.senderAddress}`,
      check.mustInclude.includes("art14_source_notice")
        ? art14Notice(language, { company: brief.company, source: b.source, objectUrl: brief.objectUrl })
        : `${language === "pt-PT" ? "Não quer receber mais mensagens?" : "Prefer not to hear from us?"} ${brief.objectUrl}`,
    ].join("\n\n");
    const fullBody = `${body.trim()}\n\n--\n${footer}`;

    const draft: OutreachDraft = {
      buyerId: b.id, channel: check.channel, language, subject, body: fullBody,
      allowed: check.allowed, complianceNotes: check.reasons,
    };
    drafts.push(draft);

    if (check.allowed) {
      const out = await run.propose({
        kind: "send_outreach",
        tenantId: deps.tenant.id,
        channel: check.channel,
        summary: `${check.channel} to ${b.company} (${b.country}), fit ${b.fitScore}: ${maskPII(subject)}`,
        payload: { buyer: b, draft },
      });
      if (out.status === "pending_approval") approvals.push(out.approval.id);
    }
  }

  return run.finish({
    scored: scored.length,
    selected: selected.length,
    blockedByCompliance: drafts.filter((d) => !d.allowed).length,
    pendingApprovals: approvals.length,
    drafts,
    ranking: scored.map((s) => ({ id: s.id, company: s.company, country: s.country, fitScore: s.fitScore, reasons: s.fitReasons })),
  });
}

/** Reply classification (Follow-up & Reply Handler). Rules first, model only if unclear. */
export type ReplyClass = "interested" | "send_catalogue" | "wrong_person" | "not_now" | "unsubscribe" | "other";

export function classifyReplyRules(text: string): ReplyClass | null {
  const t = text.toLowerCase();
  if (/\b(unsubscribe|remove me|stop|n[aã]o quero|d[eé]sinscri|abmelden|darse de baja|no more emails|opt.?out)\b/.test(t)) return "unsubscribe";
  if (/\b(catalog|catalogue|cat[aá]logo|katalog|price ?list|tabela de pre[cç]os|brochure)\b/.test(t)) return "send_catalogue";
  if (/\b(not the right person|wrong person|contact my colleague|n[aã]o sou a pessoa|pas la bonne personne)\b/.test(t)) return "wrong_person";
  if (/\b(not now|next year|later|maybe in|pas maintenant|sp[aä]ter|m[aá]s adelante|no momento n[aã]o)\b/.test(t)) return "not_now";
  if (/\b(interested|let'?s talk|call|meeting|schedule|interessad|int[eé]ress[eé]|interessiert|interesad|sounds good)\b/.test(t)) return "interested";
  return null;
}

/** Follow-up decision for one thread. Stops on any reply or objection. */
export function followUpDue(thread: { firstSentAt: Date; followUpsSent: number; replied: boolean; objected: boolean }, now = new Date()): boolean {
  const next = nextFollowUp(thread.firstSentAt, thread.followUpsSent, thread.replied || thread.objected);
  return next !== null && next <= now;
}
