// How usage reads on cards, in the inspector and in the flow bar. Never invents a price.
import type { Usage } from "./domain";

const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n));

/** Compact, for step cards: "1.2k in · 300 out". */
export const usageShort = (u?: Usage) => (u?.turns ? `${k(u.inputTokens + u.cachedInputTokens)} in · ${k(u.outputTokens)} out` : "");

/** The provider's $ figure is what the tokens would cost at API prices. On a plan account it is not a charge. */
export function costText(u?: Usage) {
  if (!u?.pricedTurns) return "Cost not reported by provider";
  const partial = u.pricedTurns < u.turns ? ` (${u.pricedTurns} of ${u.turns} turns priced)` : "";
  return `$${u.costUsd.toFixed(u.costUsd < 1 ? 3 : 2)} equivalent${partial} · not a charge on a plan account`;
}

/** Full, for the inspector and the flow bar. */
export function usageLong(u?: Usage) {
  if (!u?.turns) return "No usage reported yet";
  return `${u.inputTokens} input · ${u.cachedInputTokens} cache read · ${u.outputTokens} output tokens over ${u.turns} turn${u.turns === 1 ? "" : "s"} · ${costText(u)}`;
}
