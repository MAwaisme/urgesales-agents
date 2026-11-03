import { randomUUID } from "node:crypto";
import { evaluate, type PolicyDecision } from "../policy/approvals.ts";
import type { ChatMessage, ModelClient, RunResult } from "../router/client.ts";
import type { RouteRequest } from "../router/router.ts";
import { maxDataClass } from "../router/router.ts";
import { maskPII } from "../guardrails/pii.ts";
import type { AuditEntry, ProposedAction, Tenant } from "../types.ts";
import type { Approval, Store } from "./store.ts";

/** Executes an allowed action (send email, WhatsApp, calendar write...). */
export type Executor = (action: ProposedAction) => Promise<Record<string, unknown>>;

export type ProposeOutcome =
  | { status: "done"; decision: PolicyDecision; result: Record<string, unknown> }
  | { status: "pending_approval"; decision: PolicyDecision; approval: Approval }
  | { status: "denied"; decision: PolicyDecision };

/**
 * One agent run (PRD v3, 05 "How one agent run works"):
 * Trigger -> Load context -> Plan steps -> Route to model -> Call tools ->
 * Policy & quality check -> Act or ask approval -> Log & report.
 *
 * Every step, model call, policy decision and approval is written to the audit
 * log so owners can see why something happened.
 */
export class AgentRun {
  readonly id = randomUUID();
  costEur = 0;
  private steps: string[] = [];

  constructor(
    readonly tenant: Tenant,
    private store: Store,
    private models: ModelClient,
    private executor: Executor,
    readonly trigger: string,
  ) {
    this.log("step", { name: "trigger", trigger });
  }

  log(type: AuditEntry["type"], detail: Record<string, unknown>): void {
    this.store.audit({ at: new Date().toISOString(), tenantId: this.tenant.id, runId: this.id, type, detail });
  }

  step(name: string, detail: Record<string, unknown> = {}): void {
    this.steps.push(name);
    this.log("step", { name, ...detail });
  }

  /** Model call with data-class ceiling and budget enforced. */
  async llm(req: Omit<RouteRequest, "budgetLeftEur">, messages: ChatMessage[], opts?: { json?: boolean }): Promise<RunResult> {
    const dataClass = this.tenant.pack === "health" ? maxDataClass(req.dataClass, "health") : req.dataClass;
    const budgetLeftEur = this.tenant.monthlyAiBudgetEur - this.store.aiSpendThisMonth(this.tenant.id) - this.costEur;
    const res = await this.models.run({ ...req, dataClass, budgetLeftEur }, messages, opts);
    this.costEur += res.costEur;
    this.log("model_call", {
      task: req.task, dataClass, model: res.model, tried: res.tried, route: res.routeReason,
      tokens: res.inputTokens + res.outputTokens, costEur: Number(res.costEur.toFixed(5)),
      preview: maskPII(res.text.slice(0, 120)),
    });
    return res;
  }

  /** Act or ask approval, according to the tenant's policy. */
  async propose(action: ProposedAction): Promise<ProposeOutcome> {
    const decision = evaluate(action, this.tenant.approvalPolicy, { sentToday: this.store.sentToday(this.tenant.id) });
    this.log("policy", { kind: action.kind, verdict: decision.verdict, reason: decision.reason, summary: maskPII(action.summary) });

    if (decision.verdict === "deny") return { status: "denied", decision };
    if (decision.verdict === "needs_approval") {
      const approval = this.store.createApproval({ tenantId: this.tenant.id, runId: this.id, action, reason: decision.reason });
      this.log("approval", { id: approval.id, status: "pending" });
      return { status: "pending_approval", decision, approval };
    }
    const result = await this.executor(action);
    this.log("tool_call", { kind: action.kind, channel: action.channel, result });
    return { status: "done", decision, result };
  }

  handover(conversationId: string, reason: string, summary: string, urgent = false) {
    const h = this.store.createHandover({ tenantId: this.tenant.id, conversationId, reason, summary, urgent });
    this.log("handover", { id: h.id, reason, urgent });
    return h;
  }

  finish<T extends Record<string, unknown>>(result: T = {} as T): T & { runId: string; costEur: number } {
    const summary = Object.fromEntries(Object.entries(result).filter(([, v]) => typeof v !== "object" || v === null));
    this.log("step", { name: "finish", steps: this.steps.length, costEur: Number(this.costEur.toFixed(5)), ...summary });
    return { ...result, runId: this.id, costEur: this.costEur };
  }
}
