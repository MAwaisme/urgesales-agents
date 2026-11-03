import {
  AgentRun, aiDisclosure, knowledgeBlock, searchKnowledge,
  type Channel, type Executor, type Language, type ModelClient, type Store, type Tenant,
} from "@urgesales/engine";
import { detectLanguage } from "../health/frontdesk.ts";

/**
 * Export Pack · E4 Inbound enquiries (PRD v3, section 08).
 * Reply within minutes in the buyer's language, qualify (country, volume, use),
 * then propose a call or hand to the export manager.
 * Prices are ALWAYS approval-gated (share_price).
 */
export interface Enquiry {
  conversationId: string;
  channel: Channel;
  from: string;
  company?: string;
  country?: string;
  text: string;
}

export interface Qualification {
  country?: string;
  volume?: string;
  use?: string;
  timeline?: string;
  asksPrice: boolean;
  score: "hot" | "warm" | "cold";
}

export function qualifyRules(e: Enquiry): Qualification {
  const t = e.text;
  const volume = t.match(/\b(\d[\d.,]*\s?(pcs|pieces|units|pares|pairs|containers?|contentores?|pallets?|paletes?|kg|tons?|toneladas|m2|m²|bottles|garrafas))\b/i)?.[0];
  const country = e.country ?? t.match(/\b(france|germany|spain|italy|uk|united kingdom|netherlands|usa|united states|uae|saudi|fran[cç]a|alemanha|espanha)\b/i)?.[0];
  const timeline = t.match(/\b(asap|urgent|this month|next month|q[1-4]|\d{1,2} weeks?|\d{1,2} semanas)\b/i)?.[0];
  const use = t.match(/\b(retail|wholesale|distribution|hotel|restaurant|project|private label|marca pr[oó]pria|revenda)\b/i)?.[0];
  const asksPrice = /\b(price|pre[cç]o|quote|or[cç]amento|cota[cç][aã]o|prix|preis|precio|cost)\b/i.test(t);
  const signals = [volume, country, timeline, use].filter(Boolean).length;
  return { country, volume, use, timeline, asksPrice, score: signals >= 3 ? "hot" : signals >= 1 ? "warm" : "cold" };
}

export async function handleEnquiry(
  deps: { tenant: Tenant; store: Store; models: ModelClient; executor: Executor },
  e: Enquiry,
) {
  const { tenant, store } = deps;
  const run = new AgentRun(tenant, store, deps.models, deps.executor, `export:e4:${e.channel}`);
  const lang: Language = detectLanguage(e.text, "en");
  const prior = store.conversation(tenant.id, e.conversationId);
  store.addMessage({ tenantId: tenant.id, conversationId: e.conversationId, channel: e.channel, direction: "in", author: "contact", text: e.text });

  const q = qualifyRules(e);
  run.step("qualify", { ...q });

  const hits = searchKnowledge(store.approvedKnowledge(tenant.id), e.text, 5);
  const res = await run.llm(
    { task: "converse", dataClass: "business", language: lang },
    [
      {
        role: "system",
        content:
          `You reply to an inbound B2B enquiry for ${tenant.name}, a Portuguese manufacturer. Language: ${lang}. ` +
          `Use ONLY facts in KNOWLEDGE. Never state prices, discounts or delivery promises; say the export team will send a quote. ` +
          `Ask for any missing qualification facts among: country, volume, intended use, timeline. ` +
          `Offer a short call. Max 5 sentences. No emoji.\n\nKNOWN: ${JSON.stringify(q)}\n\nKNOWLEDGE:\n${knowledgeBlock(hits) || "(none)"}`,
      },
      { role: "user", content: e.text },
    ],
  );

  const reply = (prior.length === 0 ? aiDisclosure(lang, tenant.name) + "\n\n" : "") + res.text.trim();

  const pending: string[] = [];
  if (q.asksPrice) {
    const p = await run.propose({
      kind: "share_price", tenantId: tenant.id, channel: e.channel,
      summary: `Quote requested by ${e.company ?? e.from} (${q.country ?? "?"}, ${q.volume ?? "volume ?"})`,
      payload: { enquiry: e, qualification: q },
    });
    if (p.status === "pending_approval") pending.push(p.approval.id);
  }
  if (q.score === "hot") run.handover(e.conversationId, "hot_lead", `Hot lead: ${JSON.stringify(q)}`, false);

  const out = await run.propose({
    kind: "reply_custom", tenantId: tenant.id, channel: e.channel, summary: reply.slice(0, 140),
    payload: { text: reply, conversationId: e.conversationId },
  });
  if (out.status === "pending_approval") pending.push(out.approval.id);
  if (out.status === "done") {
    store.addMessage({ tenantId: tenant.id, conversationId: e.conversationId, channel: e.channel, direction: "out", author: "agent", text: reply });
  }

  return run.finish({ qualification: q, reply, sent: out.status === "done", pendingApprovals: pending });
}
