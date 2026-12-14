// Stop rules. A check can report a fact that makes further release work unsafe: a lost lease, an unknown submission,
// a deployed revision nobody authorized (stale authorization) or a failed data check. Each opens a blocker and an Inbox
// action. While any blocker is open no gate can be approved and no step after a gate starts. Only a later check that
// proves the opposite clears a blocker; the human can recheck now or stop the release, never wave it through.
import type { Action, Blocker, BlockerKind, EngineEvent, Flow, Wait } from "../../shared/domain";
import { holdsSlot, openBlockers, TERMINAL } from "../../shared/domain";
import { downstream, upstream } from "./gates";
import { openAction, setStatus } from "./nodes";
import { checkNow, startWait } from "./waits";

export const RECHECK = "Recheck now";
export const STOP_RELEASE = "Stop the release";
export const BLOCKER_LABEL: Record<BlockerKind, string> = {
  stale_permission: "Stale authorization",
  lease_lost: "Lease lost",
  unknown_submission: "Unknown submission",
  data_check_failed: "Failed data check",
};
const AUTHORIZE = "Your authorization is required.";

type Checked = Extract<EngineEvent, { type: "wait.checked" }>;
const hhmm = (min: number) => { const d = new Date(min * 60000); return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`; };
const gatesBefore = (f: Flow, id: string) => [...upstream(f, id)].filter((g) => f.nodes[g].spec.kind === "gate");
const approvedDigests = (f: Flow, id: string) => [...new Set(gatesBefore(f, id).flatMap((g) => Object.values(f.nodes[g].approval ?? {}).map((a) => a.digest)))];
const envOf = (f: Flow, id: string) => { const a = f.nodes[id].spec.adapter; return (typeof a === "object" && a.args.find((x) => x.startsWith("env="))?.slice(4)) || "The remote"; };

/** What this check breaks and what it proves fine, judged against the wait's previous facts. */
function judge(f: Flow, w: Wait, ev: Checked, now: number) {
  const broken = new Map<BlockerKind, string>();
  const fine = new Set<BlockerKind>();
  const open = openBlockers(f).filter((b) => b.nodeId === w.nodeId);
  if (!ev.ok) return { broken, fine };
  const l = ev.lease;
  // Whose lease it is cannot be told while the submission is unknown. A run that ended releases its lease: not a loss.
  if (l && ev.submission?.state !== "unknown") {
    if (l.mine && l.expiresAt != null && l.expiresAt <= now) broken.set("lease_lost", `the lease expired at ${hhmm(l.expiresAt)} without renewal`);
    else if (w.lease?.mine && !l.mine && ev.remote !== "succeeded" && ev.remote !== "failed") broken.set("lease_lost", l.holder ? `now held by ${l.holder}` : "nobody holds it now");
    else if (l.mine) fine.add("lease_lost");
  }
  if (ev.submission?.state === "unknown") broken.set("unknown_submission", `the remote cannot match ${ev.submission.key} to one job`);
  else if (ev.submission?.state === "found") fine.add("unknown_submission");
  if (ev.revision) {
    const expect = open.find((b) => b.kind === "stale_permission")?.expect ?? approvedDigests(f, w.nodeId);
    if (expect.length && !expect.includes(ev.revision)) broken.set("stale_permission", `${envOf(f, w.nodeId)} runs ${ev.revision}; you authorized ${expect.join(", ")}`);
    else if (expect.length) fine.add("stale_permission");
  }
  if (ev.dataCheck) { if (ev.dataCheck.ok) fine.add("data_check_failed"); else broken.set("data_check_failed", ev.dataCheck.detail); }
  return { broken, fine };
}

/** Before a check is applied: clear what it proves, raise what it breaks. Returns the result to apply: a held step never succeeds. */
export function judgeCheck(f: Flow, w: Wait, ev: Checked, now: number): Checked {
  const { broken, fine } = judge(f, w, ev, now);
  for (const b of openBlockers(f)) if (b.nodeId === w.nodeId && fine.has(b.kind) && !broken.has(b.kind)) close(f, b, now, `Cleared by the check at ${hhmm(now)}`);
  for (const [kind, why] of broken) raise(f, w.nodeId, kind, why, now, kind === "stale_permission" ? approvedDigests(f, w.nodeId) : undefined);
  if (ev.dataCheck && !ev.dataCheck.ok) return { ...ev, remote: "failed", reason: ev.reason ?? `Data check failed: ${ev.dataCheck.detail}` };
  if (ev.remote === "succeeded" && openBlockers(f).some((b) => b.nodeId === w.nodeId)) return { ...ev, remote: "running" };
  return ev;
}

/** After a check is applied: a step with an open blocker shows it, and an authorization it was running under is revoked. */
export function afterCheck(f: Flow, nodeId: string) {
  const b = openBlockers(f).find((x) => x.nodeId === nodeId);
  const n = f.nodes[nodeId];
  if (!b || TERMINAL.includes(n.status)) return;
  setStatus(n, "unknown", `${b.reason} Release actions are blocked. Decide in the Inbox.`);
  for (const g of gatesBefore(f, nodeId)) {
    const gate = f.nodes[g];
    if (gate.status !== "done" || !gate.approval) continue;
    gate.approval = undefined;
    for (const d of downstream(f, g)) if (f.nodes[d].status === "ready") setStatus(f.nodes[d], "blocked");
    openAction(f, g, "", gate.spec.task, ["Approve", "Reject"], false);
    setStatus(gate, "needs_input", AUTHORIZE);
  }
}

function raise(f: Flow, nodeId: string, kind: BlockerKind, why: string, now: number, expect?: string[]) {
  if (openBlockers(f).some((b) => b.nodeId === nodeId && b.kind === kind)) return;
  const id = `${nodeId}-b${Object.keys(f.blockers).length + 1}`;
  const reason = `${BLOCKER_LABEL[kind]} at ${nodeId}: ${why}.`;
  f.blockers[id] = { id, kind, nodeId, reason, at: now, ...(expect?.length ? { expect } : {}) };
  f.actions[id] = { id, attemptId: "", nodeId, question: `${reason} Release actions are blocked until a check proves this is resolved.`, options: [RECHECK, STOP_RELEASE], multi: false, version: 1, status: "open", blocker: id };
}

function close(f: Flow, b: Blocker, now: number, why: string) {
  b.clearedAt = now;
  b.cleared = why;
  const a = f.actions[b.id];
  if (a?.status === "open") { a.status = "superseded"; a.resolution = why; }
}

/** Recheck runs the step's check at once (a failed data check runs again). Stop the release cancels what is left of it. */
export function answerBlocker(f: Flow, act: Action, choice: string | undefined, now: number): string | undefined {
  const b = f.blockers[act.blocker!];
  if (choice === RECHECK) {
    const w = Object.values(f.waits).find((x) => x.nodeId === b.nodeId);
    if (w) checkNow(w, now);
    else { startWait(f, b.nodeId, f.nodes[b.nodeId].spec.task, now); if (f.state === "done") f.state = "running"; }
    act.resolution = `Recheck requested at ${hhmm(now)}. The blocker stays until a check proves it resolved.`;
    return undefined;
  }
  if (choice !== STOP_RELEASE) return `Choose ${RECHECK} or ${STOP_RELEASE}.`;
  const why = `You stopped the release: ${b.reason}`;
  const release = new Set<string>();
  for (const g of Object.values(f.nodes)) if (g.spec.kind === "gate") { release.add(g.spec.id); for (const d of downstream(f, g.spec.id)) release.add(d); }
  for (const id of release) {
    const n = f.nodes[id];
    if (TERMINAL.includes(n.status) || holdsSlot(f, n)) continue; // a live turn is not undone
    for (const w of Object.values(f.waits)) if (w.nodeId === id) delete f.waits[w.id];
    for (const a of Object.values(f.actions)) if (a.nodeId === id && a.status === "open" && !a.blocker) a.status = "superseded";
    setStatus(n, "cancelled", `${why} Remote work needs its own cancellation.`);
  }
  closeBlockers(f, now, "Release stopped by you");
  return undefined;
}

export function closeBlockers(f: Flow, now: number, why: string) {
  for (const b of openBlockers(f)) close(f, b, now, why);
}

/** Why a release step (a gate, or any step after one) may not start now; undefined when it may. */
export function releaseHold(f: Flow, id: string): string | undefined {
  const gates = gatesBefore(f, id);
  if (!gates.length && f.nodes[id].spec.kind !== "gate") return undefined;
  const b = openBlockers(f)[0];
  if (b) return `Release blocked: ${b.reason} Decide in the Inbox.`;
  const g = gates.find((x) => f.nodes[x].status !== "done");
  return g ? `Waits for ${g} to be approved again.` : undefined;
}

/** Gates waiting for approval show the current blocker, or the plain request once it cleared. */
export function refreshGates(f: Flow) {
  for (const g of Object.values(f.nodes)) {
    if (g.spec.kind !== "gate" || g.status !== "needs_input") continue;
    const hold = openBlockers(f).length ? releaseHold(f, g.spec.id) : undefined;
    if (hold) g.reason = hold;
    else if (g.reason?.startsWith("Release blocked")) g.reason = AUTHORIZE;
  }
}
