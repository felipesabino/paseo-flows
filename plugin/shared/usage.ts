// How usage reads on cards, in the inspector and in the flow bar. Never invents a price.
import type { Usage } from "./domain";

const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n));

/** Compact, for step cards: "1.2k in · 300 out". */
export const usageShort = (u?: Usage) => (u?.turns ? `${k(u.inputTokens + u.cachedInputTokens)} in · ${k(u.outputTokens)} out` : "");

/**
 * shortcut: both accounts are subscriptions (step 1, row 19), and a provider's $ figure on a subscription is not a charge,
 * so no $ is shown. Show `costUsd` once providers.listUsage() can tell an API-billed account apart.
 */
export const costText = (u?: Usage) => (u?.pricedTurns ? "No per-call charge on a plan account; the provider's $ estimate is not shown" : "Cost not reported by provider");

/** Full, for the inspector and the flow bar. */
export function usageLong(u?: Usage) {
  if (!u?.turns) return "No usage reported yet";
  return `${u.inputTokens} input · ${u.cachedInputTokens} cache read · ${u.outputTokens} output tokens over ${u.turns} turn${u.turns === 1 ? "" : "s"} · ${costText(u)}`;
}
