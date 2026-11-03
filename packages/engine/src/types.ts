/**
 * Core domain types shared by the engine and every sector pack.
 * See PRD v3, sections 05 (architecture) and 06 (model strategy).
 */

/** Data classes drive which models a step may use (PRD 06, R1–R2). */
export type DataClass = "public" | "business" | "personal" | "health";

/** Task types the router understands (PRD 06, "Routing by task"). */
export type TaskType =
  | "write_persuasive" // outreach, tone-sensitive replies
  | "research_long" // long web research, summaries
  | "extract" // structured extraction
  | "classify" // reply / intent classification
  | "converse" // live chat turns
  | "translate";

export type Language = "pt-PT" | "en" | "fr" | "de" | "es" | "it";

export type PackId = "export" | "health";

export type Channel = "email" | "whatsapp" | "web" | "linkedin_assisted" | "phone" | "partner_intro";

export interface Tenant {
  id: string;
  name: string;
  nif?: string;
  pack: PackId;
  plan: string;
  locale: Language;
  /** Health tenants are locked to the strictest model list. */
  dataClassCeiling: DataClass;
  approvalPolicy: ApprovalPolicy;
  monthlyAiBudgetEur: number;
}

export type ApprovalPreset = "approve_everything" | "auto_faq" | "auto_within_limits";

export interface ApprovalPolicy {
  preset: ApprovalPreset;
  /** Max outbound messages per day (PRD 07.1 step 6). */
  dailySendCap: number;
  /** Discount above this % always needs approval. */
  maxDiscountPct: number;
}

export type ActionKind =
  | "reply_faq"
  | "reply_custom"
  | "send_outreach"
  | "send_followup"
  | "book_meeting"
  | "book_appointment"
  | "send_reminder"
  | "share_price"
  | "offer_discount"
  | "update_knowledge"
  | "send_review_request";

export interface ProposedAction {
  kind: ActionKind;
  tenantId: string;
  channel: Channel;
  summary: string;
  payload: Record<string, unknown>;
  /** Only set for offer_discount. */
  discountPct?: number;
  /** True when the content comes 100% from approved knowledge. */
  fromApprovedKnowledge?: boolean;
}

export interface AuditEntry {
  at: string;
  tenantId: string;
  runId: string;
  type: "step" | "model_call" | "tool_call" | "policy" | "approval" | "handover" | "safety";
  detail: Record<string, unknown>;
}
