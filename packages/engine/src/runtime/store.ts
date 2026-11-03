import type { AuditEntry, Channel, ProposedAction, Tenant } from "../types.ts";

/** Persistence port. The API implements it with SQLite (EU-hosted). */
export interface Approval {
  id: string;
  tenantId: string;
  runId: string;
  action: ProposedAction;
  reason: string;
  status: "pending" | "approved" | "rejected" | "expired";
  createdAt: string;
  decidedAt?: string;
  decidedBy?: string;
  editedPayload?: Record<string, unknown>;
}

export interface Handover {
  id: string;
  tenantId: string;
  conversationId: string;
  reason: string;
  summary: string;
  urgent: boolean;
  status: "open" | "closed";
  createdAt: string;
}

export interface Message {
  id: string;
  tenantId: string;
  conversationId: string;
  channel: Channel;
  direction: "in" | "out";
  author: "contact" | "agent" | "staff";
  text: string;
  createdAt: string;
}

export interface KnowledgeItem {
  id: string;
  tenantId: string;
  kind: "faq" | "service" | "price" | "hours" | "policy" | "product" | "tone";
  question?: string;
  content: string;
  approved: boolean;
}

export interface Store {
  getTenant(id: string): Tenant | undefined;
  audit(e: AuditEntry): void;
  createApproval(a: Omit<Approval, "id" | "status" | "createdAt">): Approval;
  createHandover(h: Omit<Handover, "id" | "status" | "createdAt">): Handover;
  addMessage(m: Omit<Message, "id" | "createdAt">): Message;
  conversation(tenantId: string, conversationId: string): Message[];
  approvedKnowledge(tenantId: string): KnowledgeItem[];
  sentToday(tenantId: string): number;
  aiSpendThisMonth(tenantId: string): number;
  isSuppressed(tenantId: string, contact: string): boolean;
}
