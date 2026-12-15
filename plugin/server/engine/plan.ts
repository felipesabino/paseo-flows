import { isEnabled, type Plan, type Profile } from "../../shared/domain";
import { latestProfiles } from "../../shared/profiles";

export type PlanCheck = { ok: true; order: string[]; warnings: string[] } | { ok: false; errors: string[] };

/** Rejects duplicate ids, missing dependencies, missing profiles or adapters, and cycles. Returns a topological order. */
export function checkPlan(plan: Plan, profiles: Profile[]): PlanCheck {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const n of plan.nodes) {
    if (ids.has(n.id)) errors.push(`Duplicate step id "${n.id}".`);
    ids.add(n.id);
  }
  // The newest version of each profile decides whether it exists and is enabled. Old events have no flag: absent means enabled.
  const latest = latestProfiles(profiles);
  const known = new Set(latest.map((p) => p.id));
  const disabled = new Set(latest.filter((p) => !isEnabled(p)).map((p) => p.id));
  for (const n of plan.nodes) {
    for (const d of n.needs) if (!ids.has(d)) errors.push(`"${n.id}" needs "${d}", which is not in the plan.`);
    if (n.forkOf && !ids.has(n.forkOf)) errors.push(`"${n.id}" is forked from "${n.forkOf}", which is not in the plan.`);
    if (n.kind === "seat" && !n.profile) errors.push(`Seat "${n.id}" has no profile.`);
    if (n.kind === "seat" && n.profile && !known.has(n.profile)) errors.push(`Seat "${n.id}" uses profile "${n.profile}", which does not exist.`);
    if (n.kind === "seat" && n.profile && disabled.has(n.profile)) errors.push(`Seat "${n.id}" uses profile "${n.profile}", which is disabled. Enable it or pick another profile.`);
    if (n.kind === "adapter" && !n.adapter) errors.push(`Adapter step "${n.id}" names no adapter.`);
  }
  if (errors.length) return { ok: false, errors };

  // Kahn's algorithm over `needs` only; fork edges are history and never order execution.
  const indeg = new Map(plan.nodes.map((n) => [n.id, n.needs.length]));
  const order: string[] = [];
  const queue = plan.nodes.filter((n) => n.needs.length === 0).map((n) => n.id);
  while (queue.length) {
    const id = queue.shift()!;
    order.push(id);
    for (const n of plan.nodes) {
      if (!n.needs.includes(id)) continue;
      const left = indeg.get(n.id)! - 1;
      indeg.set(n.id, left);
      if (left === 0) queue.push(n.id);
    }
  }
  if (order.length !== plan.nodes.length) {
    const stuck = plan.nodes.filter((n) => !order.includes(n.id)).map((n) => n.id);
    return { ok: false, errors: [`The plan has a cycle through: ${stuck.join(", ")}.`] };
  }
  const warnings: string[] = [];
  for (const n of plan.nodes) {
    if (n.kind !== "seat") continue;
    if (!n.done && !n.check) warnings.push(`Seat "${n.id}" has no done criterion or structured check.`);
    else if (!n.check) warnings.push(`Seat "${n.id}" has no structured check (deliverable and verify).`);
  }
  return { ok: true, order, warnings };
}
