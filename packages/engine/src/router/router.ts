import type { DataClass, Language, TaskType } from "../types.ts";
import { CATALOGUE, isEuRegion, type ModelSpec, type SourceId } from "./providers.ts";

export interface RouteRequest {
  task: TaskType;
  dataClass: DataClass;
  language: Language;
  /** Enterprise single-vendor mode (PRD 06, R6). */
  onlySource?: SourceId;
  /** Remaining AI budget for this tenant this month, EUR (PRD 06, R5). */
  budgetLeftEur?: number;
}

export interface RouteDecision {
  primary: ModelSpec;
  fallbacks: ModelSpec[];
  reason: string;
}

export class RoutingError extends Error {}

const DATA_RANK: Record<DataClass, number> = { public: 0, business: 1, personal: 2, health: 3 };

/** When a step touches several data classes, the strictest one wins. */
export function maxDataClass(...classes: DataClass[]): DataClass {
  return classes.reduce<DataClass>((a, b) => (DATA_RANK[b] > DATA_RANK[a] ? b : a), "public");
}

/**
 * Pick a model for one agent step.
 * - R2: the data class limits the eligible list. Health => EU-native / self-hosted only.
 * - R3: returns ordered fallbacks.
 * - R5: when budget is low, cheaper models win.
 */
export function route(req: RouteRequest, available: ModelSpec[] = CATALOGUE): RouteDecision {
  let pool = available.filter((m) => isEuRegion(m.region) && m.dataClasses.includes(req.dataClass));
  if (req.onlySource) pool = pool.filter((m) => m.source === req.onlySource);
  if (pool.length === 0) {
    throw new RoutingError(
      `No approved EU model can handle data class "${req.dataClass}"${req.onlySource ? ` from ${req.onlySource}` : ""}.`,
    );
  }

  const lowBudget = req.budgetLeftEur !== undefined && req.budgetLeftEur < 5;

  const score = (m: ModelSpec): number => {
    let s = 0;
    if (m.strengths.includes(req.task)) s += 3;
    if (req.task === "write_persuasive" && m.tier === "top") s += 2;
    if (req.task === "research_long" && m.tier === "long_context") s += 2;
    if ((req.task === "classify" || req.task === "extract") && m.tier === "fast") s += 2;
    if (req.language === "pt-PT") s += m.ptPtScore * 2;
    s -= lowBudget ? m.costPerMTokEur : m.costPerMTokEur * 0.05;
    return s;
  };

  const ranked = [...pool].sort((a, b) => score(b) - score(a));
  const primary = ranked[0]!;
  return {
    primary,
    fallbacks: ranked.slice(1, 3),
    reason: `task=${req.task} data=${req.dataClass} lang=${req.language}${lowBudget ? " low-budget" : ""} -> ${primary.label}`,
  };
}
