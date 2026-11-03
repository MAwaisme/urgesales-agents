import type { Executor, ProposedAction } from "@urgesales/engine";
import type { SqliteStore } from "./db.ts";

/**
 * Executes approved/allowed actions.
 * MVP: real sends are behind provider adapters; without credentials we record
 * the outbound message in the conversation ("sandbox delivery") so the whole
 * flow is testable end-to-end without contacting anyone.
 */
export function buildExecutor(store: SqliteStore, env = process.env): Executor {
  const sandbox = !env.WHATSAPP_PROVIDER_TOKEN && !env.SMTP_URL;

  return async (action: ProposedAction) => {
    const p = action.payload as Record<string, unknown>;
    switch (action.kind) {
      case "book_appointment": {
        const at = guessDate(String(p.preferredTime ?? ""));
        const id = store.addAppointment(action.tenantId, {
          patientName: String(p.name), phone: String(p.phone), type: String(p.appointmentType),
          at: at.toISOString(), language: "pt-PT", whatsappOptIn: action.channel === "whatsapp",
        });
        const when = new Intl.DateTimeFormat("pt-PT", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Lisbon" }).format(at);
        return { appointmentId: id, at: at.toISOString(), confirmation: `Marcação registada: ${p.appointmentType}, ${when}. Enviamos lembrete antes da consulta.`, sandbox };
      }
      case "reply_faq":
      case "reply_custom":
        // The pack writes the agent message into the conversation; here we would push to the channel.
        return { delivered: !sandbox, sandbox, channel: action.channel };
      case "send_outreach":
      case "send_followup": {
        const draft = p.draft as { subject: string; body: string } | undefined;
        const buyer = p.buyer as { id: string; contactEmail?: string } | undefined;
        if (buyer) {
          store.addMessage({ tenantId: action.tenantId, conversationId: `buyer:${buyer.id}`, channel: action.channel, direction: "out", author: "agent", text: `${draft?.subject ?? ""}\n\n${draft?.body ?? ""}` });
          store.setBuyerScore(action.tenantId, buyer.id, Number((p.buyer as { fitScore?: number }).fitScore ?? 0), "contacted");
        }
        return { delivered: !sandbox, sandbox, to: buyer?.contactEmail ?? null };
      }
      default:
        return { recorded: true, sandbox };
    }
  };
}

/** Very small PT/EN day parser for demo bookings; real bookings use the calendar. */
function guessDate(s: string): Date {
  const d = new Date();
  d.setUTCHours(10, 0, 0, 0);
  const t = s.toLowerCase();
  const days = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
  const en = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  let idx = days.findIndex((x) => t.includes(x));
  if (idx < 0) idx = en.findIndex((x) => t.includes(x));
  if (t.includes("amanh") || t.includes("tomorrow")) d.setUTCDate(d.getUTCDate() + 1);
  else if (idx >= 0) d.setUTCDate(d.getUTCDate() + (((idx - d.getUTCDay()) + 7) % 7 || 7));
  else d.setUTCDate(d.getUTCDate() + 2);
  const hm = t.match(/(\d{1,2})\s?[h:]\s?(\d{2})?/);
  if (hm) d.setUTCHours(Number(hm[1]), Number(hm[2] ?? 0));
  else if (/tarde|afternoon/.test(t)) d.setUTCHours(15);
  return d;
}
