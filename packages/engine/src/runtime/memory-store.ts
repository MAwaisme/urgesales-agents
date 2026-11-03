import { randomUUID } from "node:crypto";
import type { AuditEntry, Tenant } from "../types.ts";
import type { Approval, Handover, KnowledgeItem, Message, Store } from "./store.ts";

/** In-memory Store for tests and demos. */
export class MemoryStore implements Store {
  tenants = new Map<string, Tenant>();
  audits: AuditEntry[] = [];
  approvals: Approval[] = [];
  handovers: Handover[] = [];
  messages: Message[] = [];
  knowledge: KnowledgeItem[] = [];
  suppressed = new Set<string>();
  sent = 0;

  getTenant(id: string) { return this.tenants.get(id); }
  audit(e: AuditEntry) { this.audits.push(e); }
  createApproval(a: Omit<Approval, "id" | "status" | "createdAt">): Approval {
    const x: Approval = { ...a, id: randomUUID(), status: "pending", createdAt: new Date().toISOString() };
    this.approvals.push(x);
    return x;
  }
  createHandover(h: Omit<Handover, "id" | "status" | "createdAt">): Handover {
    const x: Handover = { ...h, id: randomUUID(), status: "open", createdAt: new Date().toISOString() };
    this.handovers.push(x);
    return x;
  }
  addMessage(m: Omit<Message, "id" | "createdAt">): Message {
    const x: Message = { ...m, id: randomUUID(), createdAt: new Date().toISOString() };
    this.messages.push(x);
    if (x.direction === "out") this.sent++;
    return x;
  }
  conversation(tenantId: string, conversationId: string) {
    return this.messages.filter((m) => m.tenantId === tenantId && m.conversationId === conversationId);
  }
  approvedKnowledge(tenantId: string) { return this.knowledge.filter((k) => k.tenantId === tenantId && k.approved); }
  sentToday() { return 0; }
  aiSpendThisMonth() { return 0; }
  isSuppressed(_t: string, contact: string) { return this.suppressed.has(contact.toLowerCase()); }
}
