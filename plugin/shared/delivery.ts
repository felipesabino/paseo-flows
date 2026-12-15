// The text a merge sends to the origin chat. Shared so the merge preview shows exactly what the engine sends.
// The origin has no other record of the work, so the text carries summaries and accepted claims, not only ids.
import type { Flow } from "./domain";
import { selectionOf } from "./templates";

/** A candidate merges only once picked: losers and a "no winner" stay in the flow, never in the merge (Felipe, 2026-12-15). */
const unpicked = (f: Flow, id: string) => { const g = selectionOf(f, id); return !!g && (g.status !== "done" || g.selected !== id); };

/** The merge basis: done seats with an output newer than the last delivery. */
export function mergeBasis(f: Flow) {
  const b: Record<string, number> = {};
  for (const [id, n] of Object.entries(f.nodes)) if (n.spec.kind === "seat" && n.status === "done" && n.outputRev > (f.delivered[id] ?? 0) && !unpicked(f, id)) b[id] = n.outputRev;
  return b;
}

/** Every step ended but some output was never delivered: the flow still needs a merge, so it is not finished. */
export const readyToMerge = (f: Flow) => f.state === "done" && Object.keys(mergeBasis(f)).length > 0;

export function composeDelivery(f: Flow, basis: Record<string, number>, decisions: Record<string, string>) {
  const by = (d: string) => Object.entries(decisions).filter(([, v]) => v === d).map(([k]) => k);
  const missing = Object.values(f.nodes).filter((n) => n.spec.kind === "seat" && !(n.spec.id in basis) && n.status !== "done").map((n) => n.spec.id);
  const seats = Object.entries(basis).flatMap(([id, rev]) => {
    const n = f.nodes[id];
    const accepted = (n?.findings ?? []).filter((x) => decisions[x.id] === "accept");
    return [
      ``,
      `${id} r${rev} · ${n?.spec.task ?? ""}`,
      ...(n?.summary ? [`Summary: ${n.summary}`] : []),
      ...accepted.map((x) => `- [${x.id}] ${x.claim}${x.sources.length ? ` Sources: ${x.sources.join(", ")}.` : ""}${x.limits ? ` Limits: ${x.limits}` : ""}`),
    ];
  });
  const others = (["defer", "reject", "challenge"] as const).map((d) => `${d === "defer" ? "Deferred" : d === "reject" ? "Rejected" : "Challenged"}: ${by(d).join(", ") || "none"}.`);
  return [
    `Flow update · ${f.plan.goal} · plan r${f.planRev}`,
    `Included: ${Object.entries(basis).map(([id, rev]) => `${id} r${rev}`).join(", ")}.${missing.length ? ` Not included yet: ${missing.join(", ")}.` : ""}`,
    ...seats,
    ``,
    `Accepted findings are listed above. ${others.join(" ")}`,
  ].join("\n");
}
