import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type {
  Approval, AuditEntry, Handover, KnowledgeItem, Message, Store, Tenant,
} from "@urgesales/engine";

/**
 * SQLite persistence (node:sqlite, no native deps).
 * Production: run on EU infrastructure with an encrypted volume; swap for
 * Postgres behind the same Store interface when multi-instance is needed.
 */
const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, nif TEXT, pack TEXT NOT NULL CHECK (pack IN ('export','health')),
  plan TEXT NOT NULL, locale TEXT NOT NULL DEFAULT 'pt-PT', data_class_ceiling TEXT NOT NULL,
  approval_policy TEXT NOT NULL, monthly_ai_budget_eur REAL NOT NULL DEFAULT 50,
  settings TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('owner','manager','staff','viewer')),
  password_hash TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS knowledge (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, question TEXT, content TEXT NOT NULL, approved INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL, channel TEXT NOT NULL, direction TEXT NOT NULL, author TEXT NOT NULL,
  text TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_conv ON messages(tenant_id, conversation_id, created_at);
CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, run_id TEXT NOT NULL,
  action TEXT NOT NULL, reason TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL,
  decided_at TEXT, decided_by TEXT, edited_payload TEXT
);
CREATE INDEX IF NOT EXISTS approvals_status ON approvals(tenant_id, status);
CREATE TABLE IF NOT EXISTS handovers (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL, reason TEXT NOT NULL, summary TEXT NOT NULL, urgent INTEGER NOT NULL,
  status TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, run_id TEXT NOT NULL, type TEXT NOT NULL,
  detail TEXT NOT NULL, at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_run ON audit(tenant_id, run_id);
CREATE TABLE IF NOT EXISTS suppression (
  tenant_id TEXT NOT NULL, contact TEXT NOT NULL, reason TEXT, created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, contact)
);
CREATE TABLE IF NOT EXISTS appointments (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  patient_name TEXT NOT NULL, phone TEXT NOT NULL, type TEXT NOT NULL, at TEXT NOT NULL, status TEXT NOT NULL,
  language TEXT NOT NULL, whatsapp_opt_in INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS buyers (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  company TEXT NOT NULL, country TEXT NOT NULL, website TEXT, contact_name TEXT, contact_email TEXT,
  recipient_type TEXT NOT NULL, description TEXT, source TEXT NOT NULL, fit_score INTEGER, stage TEXT NOT NULL DEFAULT 'new',
  created_at TEXT NOT NULL,
  relationship TEXT, last_order_at TEXT, last_order_summary TEXT, total_orders INTEGER
);
CREATE TABLE IF NOT EXISTS revoked_tokens (token TEXT PRIMARY KEY, expires_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at TEXT NOT NULL
);
`;

const now = () => new Date().toISOString();

export class SqliteStore implements Store {
  db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(SCHEMA);
    // Lightweight migration for databases created before E3 (relationship columns).
    const cols = (this.db.prepare("PRAGMA table_info(buyers)").all() as { name: string }[]).map((c) => c.name);
    for (const [c, t] of [["relationship", "TEXT"], ["last_order_at", "TEXT"], ["last_order_summary", "TEXT"], ["total_orders", "INTEGER"]] as const) {
      if (!cols.includes(c)) this.db.exec(`ALTER TABLE buyers ADD COLUMN ${c} ${t}`);
    }
  }

  // ---- tenants
  getTenant(id: string): Tenant | undefined {
    const r = this.db.prepare("SELECT * FROM tenants WHERE id = ?").get(id) as Record<string, string | number> | undefined;
    if (!r) return undefined;
    return {
      id: String(r.id), name: String(r.name), nif: r.nif ? String(r.nif) : undefined, pack: r.pack as Tenant["pack"],
      plan: String(r.plan), locale: r.locale as Tenant["locale"], dataClassCeiling: r.data_class_ceiling as Tenant["dataClassCeiling"],
      approvalPolicy: JSON.parse(String(r.approval_policy)), monthlyAiBudgetEur: Number(r.monthly_ai_budget_eur),
    };
  }
  tenantSettings(id: string): Record<string, unknown> {
    const r = this.db.prepare("SELECT settings FROM tenants WHERE id = ?").get(id) as { settings: string } | undefined;
    return r ? JSON.parse(r.settings) : {};
  }
  createTenant(t: Omit<Tenant, "id"> & { id?: string; settings?: Record<string, unknown> }): Tenant {
    const id = t.id ?? randomUUID();
    this.db.prepare(
      "INSERT INTO tenants (id,name,nif,pack,plan,locale,data_class_ceiling,approval_policy,monthly_ai_budget_eur,settings,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    ).run(id, t.name, t.nif ?? null, t.pack, t.plan, t.locale, t.dataClassCeiling, JSON.stringify(t.approvalPolicy), t.monthlyAiBudgetEur, JSON.stringify(t.settings ?? {}), now());
    return this.getTenant(id)!;
  }
  updatePolicy(id: string, policy: Tenant["approvalPolicy"]) {
    this.db.prepare("UPDATE tenants SET approval_policy = ? WHERE id = ?").run(JSON.stringify(policy), id);
  }

  // ---- audit
  audit(e: AuditEntry) {
    this.db.prepare("INSERT INTO audit (tenant_id,run_id,type,detail,at) VALUES (?,?,?,?,?)").run(e.tenantId, e.runId, e.type, JSON.stringify(e.detail), e.at);
  }
  auditFor(tenantId: string, limit = 200) {
    return (this.db.prepare("SELECT * FROM audit WHERE tenant_id = ? ORDER BY id DESC LIMIT ?").all(tenantId, limit) as Record<string, string>[])
      .map((r) => ({ ...r, detail: JSON.parse(r.detail!) }));
  }

  // ---- approvals
  createApproval(a: Omit<Approval, "id" | "status" | "createdAt">): Approval {
    const x: Approval = { ...a, id: randomUUID(), status: "pending", createdAt: now() };
    this.db.prepare("INSERT INTO approvals (id,tenant_id,run_id,action,reason,status,created_at) VALUES (?,?,?,?,?,?,?)")
      .run(x.id, x.tenantId, x.runId, JSON.stringify(x.action), x.reason, x.status, x.createdAt);
    return x;
  }
  private rowToApproval(r: Record<string, string | null>): Approval {
    return {
      id: r.id!, tenantId: r.tenant_id!, runId: r.run_id!, action: JSON.parse(r.action!), reason: r.reason!,
      status: r.status as Approval["status"], createdAt: r.created_at!, decidedAt: r.decided_at ?? undefined,
      decidedBy: r.decided_by ?? undefined, editedPayload: r.edited_payload ? JSON.parse(r.edited_payload) : undefined,
    };
  }
  listApprovals(tenantId: string, status = "pending"): Approval[] {
    return (this.db.prepare("SELECT * FROM approvals WHERE tenant_id = ? AND status = ? ORDER BY created_at DESC").all(tenantId, status) as Record<string, string | null>[])
      .map((r) => this.rowToApproval(r));
  }
  getApproval(tenantId: string, id: string): Approval | undefined {
    const r = this.db.prepare("SELECT * FROM approvals WHERE tenant_id = ? AND id = ?").get(tenantId, id) as Record<string, string | null> | undefined;
    return r ? this.rowToApproval(r) : undefined;
  }
  decideApproval(id: string, status: "approved" | "rejected" | "expired", by: string, edited?: Record<string, unknown>) {
    this.db.prepare("UPDATE approvals SET status = ?, decided_at = ?, decided_by = ?, edited_payload = ? WHERE id = ? AND status = 'pending'")
      .run(status, now(), by, edited ? JSON.stringify(edited) : null, id);
  }

  // ---- handovers
  createHandover(h: Omit<Handover, "id" | "status" | "createdAt">): Handover {
    const x: Handover = { ...h, id: randomUUID(), status: "open", createdAt: now() };
    this.db.prepare("INSERT INTO handovers (id,tenant_id,conversation_id,reason,summary,urgent,status,created_at) VALUES (?,?,?,?,?,?,?,?)")
      .run(x.id, x.tenantId, x.conversationId, x.reason, x.summary, x.urgent ? 1 : 0, x.status, x.createdAt);
    return x;
  }
  listHandovers(tenantId: string, status = "open") {
    return (this.db.prepare("SELECT * FROM handovers WHERE tenant_id = ? AND status = ? ORDER BY urgent DESC, created_at DESC").all(tenantId, status) as Record<string, unknown>[])
      .map((r) => ({ ...r, urgent: r.urgent === 1 }));
  }
  closeHandover(tenantId: string, id: string) {
    this.db.prepare("UPDATE handovers SET status = 'closed' WHERE tenant_id = ? AND id = ?").run(tenantId, id);
  }

  // ---- messages
  addMessage(m: Omit<Message, "id" | "createdAt">): Message {
    const x: Message = { ...m, id: randomUUID(), createdAt: now() };
    this.db.prepare("INSERT INTO messages (id,tenant_id,conversation_id,channel,direction,author,text,created_at) VALUES (?,?,?,?,?,?,?,?)")
      .run(x.id, x.tenantId, x.conversationId, x.channel, x.direction, x.author, x.text, x.createdAt);
    return x;
  }
  conversation(tenantId: string, conversationId: string): Message[] {
    return (this.db.prepare("SELECT * FROM messages WHERE tenant_id = ? AND conversation_id = ? ORDER BY created_at, rowid").all(tenantId, conversationId) as Record<string, string>[])
      .map((r) => ({ id: r.id!, tenantId: r.tenant_id!, conversationId: r.conversation_id!, channel: r.channel as Message["channel"], direction: r.direction as Message["direction"], author: r.author as Message["author"], text: r.text!, createdAt: r.created_at! }));
  }
  conversations(tenantId: string) {
    return this.db.prepare(
      `SELECT conversation_id AS id, channel, COUNT(*) AS messages, MAX(created_at) AS last_at,
        (SELECT text FROM messages m2 WHERE m2.tenant_id = m.tenant_id AND m2.conversation_id = m.conversation_id ORDER BY created_at DESC, rowid DESC LIMIT 1) AS last_text
       FROM messages m WHERE tenant_id = ? GROUP BY conversation_id ORDER BY last_at DESC LIMIT 100`,
    ).all(tenantId);
  }

  // ---- knowledge
  approvedKnowledge(tenantId: string): KnowledgeItem[] {
    return this.knowledge(tenantId).filter((k) => k.approved);
  }
  knowledge(tenantId: string): KnowledgeItem[] {
    return (this.db.prepare("SELECT * FROM knowledge WHERE tenant_id = ? ORDER BY kind, question").all(tenantId) as Record<string, string | number>[])
      .map((r) => ({ id: String(r.id), tenantId: String(r.tenant_id), kind: r.kind as KnowledgeItem["kind"], question: r.question ? String(r.question) : undefined, content: String(r.content), approved: r.approved === 1 }));
  }
  upsertKnowledge(k: Omit<KnowledgeItem, "id"> & { id?: string }) {
    const id = k.id ?? randomUUID();
    this.db.prepare(
      `INSERT INTO knowledge (id,tenant_id,kind,question,content,approved,updated_at) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET kind=excluded.kind, question=excluded.question, content=excluded.content, approved=excluded.approved, updated_at=excluded.updated_at`,
    ).run(id, k.tenantId, k.kind, k.question ?? null, k.content, k.approved ? 1 : 0, now());
    return id;
  }
  deleteKnowledge(tenantId: string, id: string) {
    this.db.prepare("DELETE FROM knowledge WHERE tenant_id = ? AND id = ?").run(tenantId, id);
  }

  // ---- counters
  sentToday(tenantId: string): number {
    const r = this.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE tenant_id = ? AND direction = 'out' AND created_at >= ?").get(tenantId, new Date().toISOString().slice(0, 10)) as { n: number };
    return r.n;
  }
  aiSpendThisMonth(tenantId: string): number {
    const r = this.db.prepare(
      "SELECT COALESCE(SUM(json_extract(detail,'$.costEur')),0) AS s FROM audit WHERE tenant_id = ? AND type = 'model_call' AND at >= ?",
    ).get(tenantId, new Date().toISOString().slice(0, 7)) as { s: number };
    return r.s;
  }

  // ---- suppression (global per tenant; objections are permanent)
  isSuppressed(tenantId: string, contact: string) {
    return !!this.db.prepare("SELECT 1 FROM suppression WHERE tenant_id = ? AND contact = ?").get(tenantId, contact.toLowerCase());
  }
  suppress(tenantId: string, contact: string, reason: string) {
    this.db.prepare("INSERT OR IGNORE INTO suppression (tenant_id,contact,reason,created_at) VALUES (?,?,?,?)").run(tenantId, contact.toLowerCase(), reason, now());
  }

  // ---- report (PRD 07.4)
  weeklyReport(tenantId: string) {
    const since = new Date(Date.now() - 7 * 86400_000).toISOString();
    const q = (sql: string, ...p: (string | number)[]) => (this.db.prepare(sql).get(tenantId, ...p) as { n: number }).n;
    return {
      since,
      conversations: q("SELECT COUNT(DISTINCT conversation_id) AS n FROM messages WHERE tenant_id = ? AND created_at >= ?", since),
      messagesIn: q("SELECT COUNT(*) AS n FROM messages WHERE tenant_id = ? AND direction='in' AND created_at >= ?", since),
      messagesOut: q("SELECT COUNT(*) AS n FROM messages WHERE tenant_id = ? AND direction='out' AND created_at >= ?", since),
      bookings: q("SELECT COUNT(*) AS n FROM audit WHERE tenant_id = ? AND type='tool_call' AND json_extract(detail,'$.kind') IN ('book_appointment','book_meeting') AND at >= ?", since),
      handovers: q("SELECT COUNT(*) AS n FROM handovers WHERE tenant_id = ? AND created_at >= ?", since),
      safetyRedirects: q("SELECT COUNT(*) AS n FROM audit WHERE tenant_id = ? AND type='safety' AND at >= ?", since),
      pendingApprovals: q("SELECT COUNT(*) AS n FROM approvals WHERE tenant_id = ? AND status='pending' AND created_at >= ?", "0"),
      aiCostEur: Number(this.aiSpendThisMonth(tenantId).toFixed(4)),
      modelCalls: q("SELECT COUNT(*) AS n FROM audit WHERE tenant_id = ? AND type='model_call' AND at >= ?", since),
    };
  }

  // ---- buyers & appointments
  addBuyer(tenantId: string, b: Record<string, unknown>) {
    const id = String(b.id ?? randomUUID());
    this.db.prepare("INSERT OR REPLACE INTO buyers (id,tenant_id,company,country,website,contact_name,contact_email,recipient_type,description,source,fit_score,stage,created_at,relationship,last_order_at,last_order_summary,total_orders) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, tenantId, String(b.company), String(b.country).toUpperCase(), (b.website as string) ?? null, (b.contactName as string) ?? null, (b.contactEmail as string) ?? null,
        String(b.recipientType ?? "company_generic"), (b.description as string) ?? null, String(b.source ?? "import"), (b.fitScore as number) ?? null, String(b.stage ?? "new"), now(),
        (b.relationship as string) ?? null, (b.lastOrderAt as string) ?? null, (b.lastOrderSummary as string) ?? null, (b.totalOrders as number) ?? null);
    return id;
  }
  buyers(tenantId: string) {
    return (this.db.prepare("SELECT * FROM buyers WHERE tenant_id = ? ORDER BY COALESCE(fit_score,-1) DESC, company").all(tenantId) as Record<string, string | number | null>[]).map((r) => ({
      id: String(r.id), company: String(r.company), country: String(r.country), website: r.website ?? undefined, contactName: r.contact_name ?? undefined,
      contactEmail: r.contact_email ?? undefined, recipientType: String(r.recipient_type), description: r.description ?? undefined, source: String(r.source),
      fitScore: r.fit_score ?? undefined, stage: String(r.stage),
      relationship: r.relationship ?? undefined, lastOrderAt: r.last_order_at ?? undefined, lastOrderSummary: r.last_order_summary ?? undefined,
      totalOrders: r.total_orders ?? undefined,
    }));
  }
  setBuyerScore(tenantId: string, id: string, score: number, stage?: string) {
    this.db.prepare("UPDATE buyers SET fit_score = ?, stage = COALESCE(?, stage) WHERE tenant_id = ? AND id = ?").run(score, stage ?? null, tenantId, id);
  }
  addAppointment(tenantId: string, a: { patientName: string; phone: string; type: string; at: string; language: string; whatsappOptIn: boolean }) {
    const id = randomUUID();
    this.db.prepare("INSERT INTO appointments (id,tenant_id,patient_name,phone,type,at,status,language,whatsapp_opt_in,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run(id, tenantId, a.patientName, a.phone, a.type, a.at, "booked", a.language, a.whatsappOptIn ? 1 : 0, now());
    return id;
  }
  appointments(tenantId: string) {
    return this.db.prepare("SELECT * FROM appointments WHERE tenant_id = ? ORDER BY at").all(tenantId);
  }

  // ---- users / sessions
  createUser(u: { id?: string; tenantId: string; email: string; name: string; role: string; passwordHash: string }) {
    const id = u.id ?? randomUUID();
    this.db.prepare("INSERT INTO users (id,tenant_id,email,name,role,password_hash,created_at) VALUES (?,?,?,?,?,?,?)")
      .run(id, u.tenantId, u.email.toLowerCase(), u.name, u.role, u.passwordHash, now());
    return id;
  }
  userByEmail(email: string) {
    return this.db.prepare("SELECT * FROM users WHERE email = ?").get(email.toLowerCase()) as
      | { id: string; tenant_id: string; email: string; name: string; role: string; password_hash: string } | undefined;
  }
  createSession(userId: string, token: string, days = 14) {
    this.db.prepare("INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)").run(token, userId, new Date(Date.now() + days * 86400_000).toISOString());
  }
  sessionUser(token: string) {
    return this.db.prepare(
      "SELECT u.id, u.tenant_id, u.email, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ?",
    ).get(token, now()) as { id: string; tenant_id: string; email: string; name: string; role: string } | undefined;
  }
  deleteSession(token: string) {
    this.db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
  }
  /** Logout for stateless tokens: per-instance deny list (tokens also expire after 14 days). */
  revokeToken(token: string) {
    this.db.prepare("INSERT OR REPLACE INTO revoked_tokens (token,expires_at) VALUES (?,?)").run(token, new Date(Date.now() + 14 * 86400_000).toISOString());
  }
  isTokenRevoked(token: string) {
    return !!this.db.prepare("SELECT 1 FROM revoked_tokens WHERE token = ?").get(token);
  }

  /** GDPR erasure for a contact across a tenant (PRD 12). */
  eraseContact(tenantId: string, contact: string) {
    const convs = this.db.prepare("SELECT DISTINCT conversation_id FROM messages WHERE tenant_id = ? AND conversation_id LIKE ?").all(tenantId, `%${contact}%`) as { conversation_id: string }[];
    for (const c of convs) this.db.prepare("DELETE FROM messages WHERE tenant_id = ? AND conversation_id = ?").run(tenantId, c.conversation_id);
    this.db.prepare("DELETE FROM buyers WHERE tenant_id = ? AND contact_email = ?").run(tenantId, contact.toLowerCase());
    this.db.prepare("DELETE FROM appointments WHERE tenant_id = ? AND phone = ?").run(tenantId, contact);
    this.suppress(tenantId, contact, "erasure_request");
    return { conversationsDeleted: convs.length };
  }
}
