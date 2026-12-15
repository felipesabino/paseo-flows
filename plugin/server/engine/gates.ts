// Merge bookkeeping and gate approvals tied to upstream artifacts.
import type { Flow, Node } from "../../shared/domain";
import { TERMINAL } from "../../shared/domain";
import { isCandidateGate } from "../../shared/templates";
import { APPROVE, openAction, REJECT, setStatus } from "./nodes";

export function delivered(f: Flow, mergeId: string, receipt: string) {
  const m = f.merges[mergeId];
  m.status = "delivered";
  m.receipt = receipt;
  for (const [id, rev] of Object.entries(m.basis)) f.delivered[id] = Math.max(f.delivered[id] ?? 0, rev);
}

export function markStale(f: Flow, nodeId: string) {
  for (const m of Object.values(f.merges)) if (m.status === "preview" && nodeId in m.basis && m.basis[nodeId] !== f.nodes[nodeId].outputRev) m.status = "stale";
}

export function upstream(f: Flow, id: string, seen = new Set<string>()): Set<string> {
  for (const d of f.nodes[id].spec.needs) if (!seen.has(d)) { seen.add(d); upstream(f, d, seen); }
  return seen;
}
export function downstream(f: Flow, id: string, seen = new Set<string>()): Set<string> {
  for (const n of Object.values(f.nodes)) if (n.spec.needs.includes(id) && !seen.has(n.spec.id)) { seen.add(n.spec.id); downstream(f, n.spec.id, seen); }
  return seen;
}
export function upstreamArtifacts(f: Flow, gateId: string) {
  const snap: Record<string, { rev: number; digest: string }> = {};
  for (const id of upstream(f, gateId)) { const a = f.nodes[id].artifact; if (a) snap[id] = { rev: a.rev, digest: a.digest }; }
  return snap;
}

/** A candidate selection gate offers finished candidates plus Reject; a decision gate offers its select options plus Reject; any other gate Approve or Reject. */
export const gateOptions = (f: Flow, g: Node) => {
  if (!g.spec.select) return [APPROVE, REJECT];
  const opts = isCandidateGate(f.nodes, g.spec) ? g.spec.select.filter((id) => f.nodes[id]?.status === "done") : g.spec.select;
  return opts.includes(REJECT) ? opts : [...opts, REJECT];
};

/** An approved gate whose upstream artifact changed is reopened, and the work after it stops until you approve again. */
export function reopenGates(f: Flow, changedId: string) {
  for (const g of Object.values(f.nodes)) {
    if (g.spec.kind !== "gate" || g.status !== "done" || !g.approval || !upstream(f, g.spec.id).has(changedId)) continue;
    const a = f.nodes[changedId].artifact!;
    if (g.approval[changedId]?.digest === a.digest) continue;
    for (const d of downstream(f, g.spec.id)) {
      const n = f.nodes[d];
      if (TERMINAL.includes(n.status)) continue; // already happened; the reopened gate does not undo it
      for (const w of Object.values(f.waits)) if (w.nodeId === d) delete f.waits[w.id];
      setStatus(n, "blocked", `Stopped: ${g.spec.id} must be approved again.`);
    }
    g.approval = undefined;
    g.selected = undefined;
    openAction(f, g.spec.id, "", `${g.spec.task} (input changed: ${changedId} r${a.rev}, ${a.digest})`, gateOptions(f, g), false);
    setStatus(g, "needs_input", `${changedId} changed after approval (now r${a.rev}, ${a.digest}). Approve again.`);
  }
}

/** Reopen a rejected (failed) gate so schedule() can open a fresh approval action once upstream needs are met. */
export function retryGate(f: Flow, gateId: string, reason?: string): string | undefined {
  if (f.state === "cancelled") return "The flow is cancelled.";
  const g = f.nodes[gateId];
  if (!g) return `Unknown step ${gateId}.`;
  if (g.spec.kind !== "gate") return `Only a rejected gate can be retried; ${gateId} is a ${g.spec.kind}.`;
  if (g.status !== "failed") return `Gate ${gateId} is ${g.status}, not rejected.`;
  g.approval = undefined;
  g.selected = undefined;
  setStatus(g, "blocked", reason);
  // Clear stale dead-step reasons on downstream blocked nodes so schedule() re-evaluates them cleanly.
  for (const d of downstream(f, gateId)) {
    const dn = f.nodes[d];
    if (dn.status === "blocked") dn.reason = undefined;
  }
  if (f.state === "done") f.state = "running";
  return undefined;
}
