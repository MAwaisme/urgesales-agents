/**
 * Shared follow-up & reminder scheduling (PRD 05 matrix: used by every pack).
 */

/** Export E1: follow-ups on day 4, 9 and 16; stop on reply or objection. */
export const OUTREACH_FOLLOWUP_DAYS = [4, 9, 16] as const;

export function nextFollowUp(firstSentAt: Date, followUpsSent: number, stopped: boolean): Date | null {
  if (stopped || followUpsSent >= OUTREACH_FOLLOWUP_DAYS.length) return null;
  const d = new Date(firstSentAt);
  d.setUTCDate(d.getUTCDate() + OUTREACH_FOLLOWUP_DAYS[followUpsSent]!);
  return d;
}

/**
 * Health H2 reminder plan: 48 h (with confirm), 24 h only if unconfirmed, 3 h.
 * Never schedules in the past.
 */
export interface ReminderSlot {
  at: Date;
  kind: "confirm_48h" | "remind_24h" | "remind_3h";
  onlyIfUnconfirmed: boolean;
}

export function reminderPlan(appointmentAt: Date, now = new Date()): ReminderSlot[] {
  const h = (n: number) => new Date(appointmentAt.getTime() - n * 3600_000);
  const plan: ReminderSlot[] = [
    { at: h(48), kind: "confirm_48h", onlyIfUnconfirmed: false },
    { at: h(24), kind: "remind_24h", onlyIfUnconfirmed: true },
    { at: h(3), kind: "remind_3h", onlyIfUnconfirmed: false },
  ];
  return plan.filter((r) => r.at > now);
}

/** Quiet hours for business-initiated messages (Lisbon time): 09:00–20:00. */
export function withinSendingHours(d: Date, tz = "Europe/Lisbon"): boolean {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: tz }).format(d));
  return hour >= 9 && hour < 20;
}
