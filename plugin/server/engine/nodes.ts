// Small state helpers shared by the reducer, the scheduler, waits and gates. Pure; mutate the cloned state only.
import type { Action, Attempt, Flow, Node, TurnUsage, Usage } from "../../shared/domain";
import { openPermissions } from "../../shared/domain";

export const APPROVE = "Approve";
export const REJECT = "Reject";
export const ALLOW = "Allow";
export const DENY = "Deny";

export function setStatus(n: Node, status: Node["status"], reason?: string) {
  n.status = status;
  n.reason = reason;
}

export const ZERO: Usage = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: 0, turns: 0, pricedTurns: 0 };
export function addUsage(to: Usage | undefined, u: TurnUsage): Usage {
  const t = to ?? { ...ZERO };
  return { inputTokens: t.inputTokens + (u.inputTokens ?? 0), cachedInputTokens: t.cachedInputTokens + (u.cachedInputTokens ?? 0), outputTokens: t.outputTokens + (u.outputTokens ?? 0),
    costUsd: t.costUsd + (u.costUsd ?? 0), turns: t.turns + 1, pricedTurns: t.pricedTurns + (u.costUsd != null ? 1 : 0) };
}

/** A turn is still active while the seat runs or waits on a tool permission. */
export const midTurn = (f: Flow, n: Node) => n.status === "running" || (n.status === "needs_input" && openPermissions(f, n.spec.id).length > 0);

/** The turn ended: permissions it was waiting on are moot, and its usage counts once. */
export function endTurn(f: Flow, a: Attempt, turnId: string, usage?: TurnUsage, via?: Attempt["reportVia"]) {
  a.turnId = turnId;
  if (via) a.reportVia = via;
  for (const p of openPermissions(f, a.nodeId)) { p.status = "superseded"; p.resolution = "The turn ended first."; }
  if (!usage) return;
  a.usage = addUsage(a.usage, usage);
  f.nodes[a.nodeId].usage = addUsage(f.nodes[a.nodeId].usage, usage);
  f.usage = addUsage(f.usage, usage);
}

export function resumeIfClear(f: Flow, nodeId: string) {
  const n = f.nodes[nodeId];
  if (n.status === "needs_input" && !openPermissions(f, nodeId).length) setStatus(n, "running");
}

export const permitOfOp = (f: Flow, opKey: string) => Object.values(f.actions).find((x) => x.permission?.opKey === opKey);
export function reopenPermission(f: Flow, act: Action, why: string) {
  act.status = "open";
  act.version += 1;
  act.resolution = undefined;
  act.permission!.opKey = undefined;
  setStatus(f.nodes[act.nodeId], "needs_input", `${act.question}. ${why} Answer again, or in Paseo.`);
}

export const attemptOfOp = (f: Flow, opKey: string) => Object.values(f.attempts).find((a) => a.opKey === opKey);
export const attemptOfAgent = (f: Flow, agentId: string) => Object.values(f.attempts).filter((a) => a.agentId === agentId).sort((a, b) => b.n - a.n)[0];
export const lastAgent = (f: Flow, n: Node) => [...n.attempts].reverse().map((id) => f.attempts[id].agentId).find(Boolean);

export function openAction(f: Flow, nodeId: string, attemptId: string, question: string, options: string[], multi: boolean): Action {
  const prior = Object.values(f.actions).filter((a) => a.nodeId === nodeId);
  for (const a of prior) if (a.status === "open") a.status = "superseded";
  const version = prior.length + 1;
  const act: Action = { id: `${nodeId}-q${version}`, attemptId, nodeId, question, options, multi, version, status: "open" };
  f.actions[act.id] = act;
  return act;
}
