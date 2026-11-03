import type { KnowledgeItem } from "./store.ts";

/**
 * Lightweight retrieval over APPROVED knowledge only (PRD 07.1 step 5).
 * Keyword scoring with accent folding; good enough for SME-sized FAQ sets
 * (tens to low hundreds of items). Swap for embeddings later behind the same API.
 */
export function fold(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

const STOP = new Set(
  "a o as os de da do das dos e em no na nos nas um uma para por com que se the of and to in is are for on at it be do you your i me my what qual quais como quanto quando onde".split(" "),
);

function tokens(s: string): string[] {
  return fold(s).split(/[^a-z0-9]+/).filter((t) => t.length > 1 && !STOP.has(t));
}

export interface Hit {
  item: KnowledgeItem;
  score: number;
}

export function searchKnowledge(items: KnowledgeItem[], query: string, k = 4): Hit[] {
  const q = new Set(tokens(query));
  if (q.size === 0) return [];
  return items
    .filter((i) => i.approved)
    .map((item) => {
      const t = tokens(`${item.question ?? ""} ${item.content}`);
      const qt = tokens(item.question ?? "");
      let score = 0;
      for (const w of t) if (q.has(w)) score += 1;
      for (const w of qt) if (q.has(w)) score += 1.5;
      // prefix match helps with Portuguese inflection (marcar / marcação)
      for (const w of q) if (w.length >= 5 && t.some((x) => x.startsWith(w.slice(0, 5)))) score += 0.5;
      return { item, score };
    })
    .filter((h) => h.score >= 1.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}

export function knowledgeBlock(hits: Hit[]): string {
  return hits.map((h, i) => `[K${i + 1}] (${h.item.kind}) ${h.item.question ? h.item.question + " — " : ""}${h.item.content}`).join("\n");
}
