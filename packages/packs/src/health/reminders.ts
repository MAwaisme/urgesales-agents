import { reminderPlan, type Language } from "@urgesales/engine";

/**
 * Health Pack · H2 No-show reduction (PRD v3, section 09).
 * 48 h reminder + confirm -> no answer: 24 h reminder -> 3 h reminder.
 * Cancel -> offer slot to waitlist. Missed -> rebooking message.
 *
 * Business-initiated WhatsApp messages need opt-in and approved templates;
 * template names below map to templates registered with the BSP.
 */
export interface Appointment {
  id: string;
  tenantId: string;
  patientName: string;
  phone: string;
  type: string;
  at: Date;
  status: "booked" | "confirmed" | "cancelled" | "attended" | "no_show";
  language: Language;
  whatsappOptIn: boolean;
}

export interface ScheduledReminder {
  appointmentId: string;
  at: Date;
  kind: "confirm_48h" | "remind_24h" | "remind_3h";
  template: string;
  onlyIfUnconfirmed: boolean;
  channel: "whatsapp" | "email";
}

export function scheduleReminders(a: Appointment, now = new Date()): ScheduledReminder[] {
  if (a.status === "cancelled") return [];
  return reminderPlan(a.at, now).map((r) => ({
    appointmentId: a.id,
    at: r.at,
    kind: r.kind,
    template: `appt_${r.kind}_${a.language.replace("-", "_").toLowerCase()}`,
    onlyIfUnconfirmed: r.onlyIfUnconfirmed,
    channel: a.whatsappOptIn ? "whatsapp" : "email",
  }));
}

export function shouldSend(r: ScheduledReminder, a: Appointment): boolean {
  if (a.status === "cancelled" || a.status === "attended" || a.status === "no_show") return false;
  if (r.onlyIfUnconfirmed && a.status === "confirmed") return false;
  return true;
}

const fmt = (d: Date, lang: Language) =>
  new Intl.DateTimeFormat(lang === "pt-PT" ? "pt-PT" : lang, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Lisbon" }).format(d);

export function reminderText(kind: ScheduledReminder["kind"], a: Appointment, clinic: string): string {
  const when = fmt(a.at, a.language);
  if (a.language === "pt-PT") {
    if (kind === "confirm_48h") return `Olá ${a.patientName}, lembramos a sua consulta (${a.type}) na ${clinic}: ${when}. Responda SIM para confirmar ou MUDAR para remarcar.`;
    if (kind === "remind_24h") return `Olá ${a.patientName}, a sua consulta na ${clinic} é amanhã, ${when}. Pode confirmar? Responda SIM ou MUDAR.`;
    return `${a.patientName}, até já! A sua consulta na ${clinic} é hoje, ${when}.`;
  }
  if (kind === "confirm_48h") return `Hello ${a.patientName}, a reminder of your ${a.type} appointment at ${clinic}: ${when}. Reply YES to confirm or CHANGE to reschedule.`;
  if (kind === "remind_24h") return `Hello ${a.patientName}, your appointment at ${clinic} is tomorrow, ${when}. Can you confirm? Reply YES or CHANGE.`;
  return `${a.patientName}, see you soon! Your appointment at ${clinic} is today, ${when}.`;
}

/** Parse a patient's reply to a reminder. */
export function parseReminderReply(text: string): "confirm" | "change" | "cancel" | "unknown" {
  const t = text.trim().toLowerCase();
  if (/^(sim|s|yes|y|confirmo|ok|confirm)\b/.test(t)) return "confirm";
  if (/\b(mudar|remarcar|alterar|change|reschedule)\b/.test(t)) return "change";
  if (/\b(cancelar|desmarcar|cancel|n[aã]o posso|can'?t make it)\b/.test(t)) return "cancel";
  return "unknown";
}

/** Waitlist: first eligible patient for the same type, FIFO. */
export interface WaitlistEntry { id: string; patientName: string; phone: string; type: string; addedAt: Date }

export function pickFromWaitlist(freed: Appointment, waitlist: WaitlistEntry[]): WaitlistEntry | undefined {
  return [...waitlist].filter((w) => w.type === freed.type).sort((a, b) => a.addedAt.getTime() - b.addedAt.getTime())[0];
}
