import type { Plan } from "../shared/domain";

/** Removing a branch also drops it from every `needs` list, so a join never waits on a removed seat. */
export function finalPlan(plan: Plan, removed: Set<string>): Plan {
  return { ...plan, nodes: plan.nodes.filter((n) => !removed.has(n.id)).map((n) => ({ ...n, needs: n.needs.filter((d) => !removed.has(d)), ...(n.select ? { select: n.select.filter((d) => !removed.has(d)) } : {}) })) };
}
