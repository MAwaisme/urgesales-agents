import type { ActionKind, ApprovalPolicy, ProposedAction } from "../types.ts";

/**
 * Approval policy engine (PRD v3, 07.1 step 6 and 07.2).
 *
 * Presets:
 * - approve_everything: nothing leaves without a human tap.
 * - auto_faq: answers fully grounded in approved knowledge go out automatically.
 * - auto_within_limits: also bookings, reminders and follow-ups, inside caps.
 *
 * Some actions ALWAYS need a human, whatever the preset.
 */
export type PolicyDecision =
  | { verdict: "allow"; reason: string }
  | { verdict: "needs_approval"; reason: string }
  | { verdict: "deny"; reason: string };

const ALWAYS_APPROVE: ActionKind[] = ["send_outreach", "share_price", "update_knowledge"];

const AUTO_WITHIN_LIMITS: ActionKind[] = [
  "reply_faq",
  "book_meeting",
  "book_appointment",
  "send_reminder",
  "send_followup",
  "send_review_request",
];

export interface PolicyContext {
  sentToday: number;
}

export function evaluate(action: ProposedAction, policy: ApprovalPolicy, ctx: PolicyContext): PolicyDecision {
  const outbound = ["send_outreach", "send_followup", "send_reminder", "send_review_request"].includes(action.kind);
  if (outbound && ctx.sentToday >= policy.dailySendCap) {
    return { verdict: "deny", reason: `Daily send cap of ${policy.dailySendCap} reached.` };
  }

  if (action.kind === "offer_discount") {
    if ((action.discountPct ?? 100) > policy.maxDiscountPct) {
      return { verdict: "needs_approval", reason: `Discount above ${policy.maxDiscountPct}% limit.` };
    }
  }

  if (ALWAYS_APPROVE.includes(action.kind)) {
    return { verdict: "needs_approval", reason: `"${action.kind}" always needs owner approval.` };
  }

  switch (policy.preset) {
    case "approve_everything":
      return { verdict: "needs_approval", reason: "Policy: approve everything." };
    case "auto_faq":
      if (action.kind === "reply_faq" && action.fromApprovedKnowledge) {
        return { verdict: "allow", reason: "FAQ answer grounded in approved knowledge." };
      }
      return { verdict: "needs_approval", reason: "Policy: only grounded FAQ answers are automatic." };
    case "auto_within_limits":
      if (AUTO_WITHIN_LIMITS.includes(action.kind)) {
        if (action.kind === "reply_faq" && !action.fromApprovedKnowledge) {
          return { verdict: "needs_approval", reason: "Answer not grounded in approved knowledge." };
        }
        return { verdict: "allow", reason: "Within configured limits." };
      }
      if (action.kind === "offer_discount") return { verdict: "allow", reason: "Discount within limit." };
      return { verdict: "needs_approval", reason: `"${action.kind}" is outside automatic limits.` };
  }
}

/** Unanswered approvals expire after 24 h and are NOT sent (PRD 07.2). */
export const APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

export function isExpired(createdAtIso: string, now = Date.now()): boolean {
  return now - Date.parse(createdAtIso) > APPROVAL_TTL_MS;
}
