// Pure engine step: (state, event) -> new state + commands for the outbox. No I/O, no clock reads.
import type { Action, Attempt, Command, EngineEvent, EngineState, Flow, Node, Profile, TurnUsage, Usage, Wait } from "../../shared/domain";
import { holdsSlot, openPermissions, PlanNodeSchema, TERMINAL } from "../../shared/domain";
import { checkPlan } from "./plan";
import { composeDelivery, mergeBasis } from "../../shared/delivery";

export type StepResult = { state: EngineState; commands: Command[]; rejected?: string };

const CHECK_EVERY = 2; // minutes
const MAX_BACKOFF = 16;
const NO_PROGRESS_WARN = 30;
export const APPROVE = "Approve";
export const REJECT = "Reject";
export const ALLOW = "Allow";
export const DENY = "Deny";

export const emptyState = (): EngineState => ({ now: 0, flows: {} });

export function reduce(prev: EngineState, ev: EngineEvent): StepResult {
  const state: EngineState = structuredClone(prev);
  state.now = Math.max(state.now, ev.at);
  const out: Command[] = [];
  const reject = (why: string): StepResult => ({ state: prev, commands: [], rejected: why });

  if (ev.type === "flow.created") {
    if (state.flows[ev.flowId]) return reject(`Flow ${ev.flowId} already exists.`);
    const check = checkPlan(ev.plan, ev.profiles);
    if (!check.ok) return reject(check.errors.join(" "));
    state.flows[ev.flowId] = createFlow(ev.flowId, ev, check.order);
    schedule(state.flows[ev.flowId], state.now, out);
    return { state, commands: out };
  }
  if (ev.type === "clock.tick") {
    for (const f of Object.values(state.flows)) dueChecks(f, state.now, out);
    return { state, commands: out };
  }

  const f = state.flows[ev.flowId];
  if (!f) return reject(`Unknown flow ${ev.flowId}.`);

  switch (ev.type) {
    case "flow.paused":
      if (f.state === "running") f.state = "paused";
      break;
    case "flow.resumed":
      if (f.state === "paused") f.state = "running";
      break;
    case "flow.cancelled":
      f.state = "cancelled";
      for (const n of Object.values(f.nodes)) if (!TERMINAL.includes(n.status)) setStatus(n, "cancelled", "Flow cancelled. Remote work needs its own cancellation.");
      f.waits = {};
      for (const a of Object.values(f.actions)) if (a.status === "open") a.status = "superseded";
      break;

    case "node.forked": {
      // A fork is a new node in a new plan revision. Its fork edge is history; it never orders execution.
      const parsed = PlanNodeSchema.safeParse(ev.node);
      if (!parsed.success) return reject(`Invalid fork: ${parsed.error.issues[0]?.message}`);
      const spec = parsed.data;
      if (!spec.forkOf) return reject("A fork must name the step it comes from.");
      const plan = { ...f.plan, nodes: [...f.plan.nodes, spec] };
      const check = checkPlan(plan, Object.values(f.profiles));
      if (!check.ok) return reject(check.errors.join(" "));
      f.plan = plan;
      f.order = check.order;
      f.planRev += 1;
      f.nodes[spec.id] = { spec, status: "blocked", attempts: [], outputRev: 0 };
      if (f.state === "done") f.state = "running";
      break;
    }

    case "attempt.launched": {
      const a = f.attempts[ev.attemptId];
      if (!a) return reject(`Unknown attempt ${ev.attemptId}.`);
      a.agentId = ev.agentId;
      const n = f.nodes[a.nodeId];
      if (n.status === "launching") setStatus(n, "running");
      break;
    }
    case "attempt.launch_failed": {
      const a = f.attempts[ev.attemptId];
      if (!a) return reject(`Unknown attempt ${ev.attemptId}.`);
      a.result = { kind: "failed", detail: ev.error };
      setStatus(f.nodes[a.nodeId], "failed", `Launch failed: ${ev.error}`);
      break;
    }
    case "op.failed": {
      const a = attemptOfOp(f, ev.opKey);
      const m = Object.values(f.merges).find((x) => x.opKey === ev.opKey);
      const p = permitOfOp(f, ev.opKey);
      if (p) reopenPermission(f, p, `Your answer did not reach the agent: ${ev.error}.`);
      else if (a) {
        a.result = { kind: "failed", detail: ev.error };
        setStatus(f.nodes[a.nodeId], "failed", `${a.via === "send" ? "Message" : "Launch"} refused: ${ev.error}`);
      } else if (m) m.status = "failed";
      else return reject(`No operation ${ev.opKey}.`);
      break;
    }
    case "op.uncertain": {
      // The effect may have happened. Never replay it blindly: surface it and ask for reconciliation.
      const a = attemptOfOp(f, ev.opKey);
      const m = Object.values(f.merges).find((x) => x.opKey === ev.opKey);
      const p = permitOfOp(f, ev.opKey);
      // A permit is safe to answer again: the adapter skips a request that is no longer pending.
      if (p) { reopenPermission(f, p, `Your answer may not have reached the agent: ${ev.note}.`); break; }
      if (a) setStatus(f.nodes[a.nodeId], "unknown", `${a.via === "send" ? "Message" : "Launch"} receipt missing: ${ev.note}. Not ${a.via === "send" ? "resent" : "relaunched"}.`);
      else if (m) m.status = "uncertain";
      else return reject(`No operation ${ev.opKey}.`);
      out.push({ kind: "reconcile", opKey: `${ev.opKey}:reconcile`, flowId: f.id, target: ev.opKey, note: ev.note });
      break;
    }
    case "op.reconciled": {
      const a = attemptOfOp(f, ev.opKey);
      const m = Object.values(f.merges).find((x) => x.opKey === ev.opKey);
      if (a) {
        const n = f.nodes[a.nodeId];
        if (n.status !== "unknown") return reject(`Step ${a.nodeId} is not waiting for reconciliation.`);
        if (ev.happened) {
          if (a.via === "launch") a.agentId = ev.agentId ?? a.agentId;
          if (!a.agentId) return reject("Reconciling a launch that happened needs its agent ID.");
          setStatus(n, "running", "Reconciled: the operation had taken effect.");
        } else {
          a.result = { kind: "failed", detail: "did not happen (reconciled)" };
          if (a.via === "send") n.pendingSend = { text: a.text ?? "", opKey: `${a.opKey}:retry` };
          setStatus(n, "ready", "Reconciled: the operation never happened. It will run again.");
        }
      } else if (m) {
        if (m.status !== "uncertain") return reject(`Merge ${m.id} is not waiting for reconciliation.`);
        if (ev.happened) delivered(f, m.id, ev.receipt ?? "reconciled");
        else m.status = "preview";
      } else return reject(`No operation ${ev.opKey}.`);
      break;
    }

    case "turn.completed": {
      const a = attemptOfAgent(f, ev.agentId);
      if (!a) return reject(`Agent ${ev.agentId} is not a seat of this flow.`);
      const n = f.nodes[a.nodeId];
      if (!midTurn(f, n)) return reject(`Turn ended for ${a.nodeId}, which is ${n.status}.`);
      endTurn(f, a, ev.turnId, ev.usage);
      if (ev.outcome === "completed" && ev.artifact && ev.predicateMet) {
        a.result = { kind: "done" };
        n.artifact = ev.artifact;
        n.outputRev = ev.artifact.rev;
        n.findings = ev.findings;
        n.summary = ev.summary;
        setStatus(n, "done");
        markStale(f, a.nodeId);
        reopenGates(f, a.nodeId);
      } else if (ev.outcome === "completed") {
        a.result = { kind: "failed", detail: "no artifact or predicate" };
        setStatus(n, "failed", ev.artifact ? "The done predicate is not met." : "The turn ended without the required artifact.");
      } else {
        a.result = { kind: ev.outcome === "canceled" ? "canceled" : "failed", detail: ev.error };
        setStatus(n, "failed", ev.outcome === "canceled" ? "The turn was cancelled." : `The turn failed: ${ev.error ?? "no detail"}`);
      }
      break;
    }
    case "turn.asked": {
      const a = attemptOfAgent(f, ev.agentId);
      if (!a) return reject(`Agent ${ev.agentId} is not a seat of this flow.`);
      const n = f.nodes[a.nodeId];
      if (!midTurn(f, n)) return reject(`Question from ${a.nodeId}, which is ${n.status}. Not shown.`);
      endTurn(f, a, ev.turnId, ev.usage);
      openAction(f, a.nodeId, a.id, ev.question, ev.options, ev.multi);
      setStatus(n, "needs_input", "Waiting for your answer. Model slot released.");
      break;
    }
    case "action.answered": {
      const act = f.actions[ev.actionId];
      if (!act) return reject(`Unknown request ${ev.actionId}.`);
      if (act.permission) return reject("Answer a permission request with Allow or Deny.");
      if (act.status !== "open" || act.version !== ev.version) {
        const newer = Object.values(f.actions).find((x) => x.nodeId === act.nodeId && x.status === "open");
        return reject(`This reply is outdated.${newer ? ` The current request is ${newer.id} (version ${newer.version}).` : ""}`);
      }
      const n = f.nodes[act.nodeId];
      if (n.spec.kind === "gate") {
        // Approval is a choice, never parsed from free text, and it is tied to the exact upstream artifacts.
        if (ev.choice !== APPROVE && ev.choice !== REJECT) return reject(`Choose ${APPROVE} or ${REJECT}.`);
        act.status = "answered";
        if (ev.choice === APPROVE) { n.approval = upstreamArtifacts(f, act.nodeId); setStatus(n, "done"); }
        else setStatus(n, "failed", `You declined the gate${ev.text ? `: ${ev.text}` : "."}`);
      } else {
        act.status = "answered";
        n.pendingSend = { text: [ev.choice, ev.text].filter(Boolean).join("\n"), opKey: `${f.id}:${act.id}:v${act.version}:answer` };
        setStatus(n, "ready", "Answer queued for the same session.");
      }
      break;
    }
    case "node.followup": {
      const n = f.nodes[ev.nodeId];
      if (!n) return reject(`Unknown step ${ev.nodeId}.`);
      if (!lastAgent(f, n)) return reject(`Step ${ev.nodeId} has no session to follow up.`);
      if (holdsSlot(f, n) || n.status === "unknown") return reject(`Step ${ev.nodeId} is ${n.status}. Send the follow-up after this turn.`);
      n.pendingSend = { text: ev.text, opKey: `${f.id}:${ev.key}:followup` };
      setStatus(n, "ready", "Follow-up queued for the same session.");
      if (f.state === "done") f.state = "running";
      break;
    }

    case "permission.requested": {
      const a = attemptOfAgent(f, ev.agentId);
      if (!a) return reject(`Agent ${ev.agentId} is not a seat of this flow.`);
      const n = f.nodes[a.nodeId];
      if (!midTurn(f, n)) return reject(`Permission request from ${a.nodeId}, which is ${n.status}.`);
      if (Object.values(f.actions).some((x) => x.permission?.requestId === ev.requestId)) break;
      const k = Object.values(f.actions).filter((x) => x.nodeId === a.nodeId && x.permission).length + 1;
      const question = `Waiting for permission: ${ev.tool}${ev.summary ? ` · ${ev.summary}` : ""}`;
      f.actions[`${a.nodeId}-p${k}`] = { id: `${a.nodeId}-p${k}`, attemptId: a.id, nodeId: a.nodeId, question, options: [ALLOW, DENY], multi: false, version: 1, status: "open", permission: { requestId: ev.requestId, agentId: ev.agentId, tool: ev.tool } };
      setStatus(n, "needs_input", `${question}. The session waits; its model slot stays reserved.`);
      break;
    }
    case "permission.answered": {
      const act = f.actions[ev.actionId];
      if (!act?.permission) return reject(`Unknown permission request ${ev.actionId}.`);
      if (act.status !== "open" || act.version !== ev.version) return reject(`This permission request is already resolved${act.resolution ? ` (${act.resolution})` : ""}.`);
      act.status = "answered";
      act.resolution = `${ev.behavior === "allow" ? "Allowed" : "Denied"} in Flows${ev.message ? `: ${ev.message}` : ""}`;
      act.permission.opKey = `${f.id}:perm:${act.permission.requestId}:v${act.version}`;
      out.push({ kind: "permit", opKey: act.permission.opKey, flowId: f.id, agentId: act.permission.agentId, requestId: act.permission.requestId, behavior: ev.behavior, ...(ev.message ? { message: ev.message } : {}) });
      resumeIfClear(f, act.nodeId);
      break;
    }
    case "permission.resolved": {
      // From the host hook, the reconcile poll, or our own permit. Closes an open request once; never responds.
      const act = Object.values(f.actions).find((x) => x.permission?.requestId === ev.requestId && x.permission.agentId === ev.agentId);
      if (!act || act.status !== "open") break;
      act.status = "answered";
      act.resolution = ev.behavior === "unknown" ? "Resolved in Paseo" : `${ev.behavior === "allow" ? "Allowed" : "Denied"} in Paseo`;
      resumeIfClear(f, act.nodeId);
      break;
    }

    case "wait.started": {
      if (!f.nodes[ev.nodeId]) return reject(`Unknown step ${ev.nodeId}.`);
      startWait(f, ev.nodeId, ev.condition, state.now, ev.jobHandle, ev.every);
      break;
    }
    case "wait.checked": {
      const w = f.waits[ev.waitId];
      if (!w) return reject(`Unknown or finished wait ${ev.waitId}.`);
      applyCheck(f, w, ev, state.now);
      break;
    }

    case "merge.previewed": {
      const basis = mergeBasis(f);
      if (!Object.keys(basis).length) return reject("No new findings to merge.");
      for (const m of Object.values(f.merges)) if (m.status === "preview") m.status = "stale";
      f.merges[ev.mergeId] = { id: ev.mergeId, basis, decisions: ev.decisions, status: "preview", tries: 0 };
      break;
    }
    case "merge.confirmed": {
      const m = f.merges[ev.mergeId];
      if (!m) return reject(`Unknown merge ${ev.mergeId}.`);
      if (m.status === "stale") return reject("The preview is stale: a branch delivered a newer revision. Review the merge again.");
      if (m.status !== "preview") return reject(`Merge ${ev.mergeId} is already ${m.status}.`);
      m.status = "sending";
      m.tries += 1;
      m.opKey = `${f.id}:${m.id}:deliver:${m.tries}`;
      out.push({ kind: "deliver", opKey: m.opKey, flowId: f.id, mergeId: m.id, agentId: f.origin.agentId, text: composeDelivery(f, m.basis, m.decisions) });
      break;
    }
    case "merge.receipt": {
      const m = Object.values(f.merges).find((x) => x.opKey === ev.opKey);
      if (!m) return reject(`No merge for operation ${ev.opKey}.`);
      if (m.status !== "delivered") delivered(f, m.id, ev.receipt);
      break;
    }
  }
  schedule(f, state.now, out);
  return { state, commands: out };
}

// ---------- helpers ----------
function createFlow(id: string, ev: Extract<EngineEvent, { type: "flow.created" }>, order: string[]): Flow {
  const latest = new Map<string, Profile>();
  for (const p of ev.profiles) if ((latest.get(p.id)?.v ?? 0) < p.v) latest.set(p.id, p);
  const pinned: Record<string, Profile> = {};
  for (const p of latest.values()) pinned[`${p.id}@v${p.v}`] = p;
  const nodes: Record<string, Node> = {};
  for (const spec of ev.plan.nodes) nodes[spec.id] = { spec, status: "blocked", attempts: [], outputRev: 0 };
  return {
    id, origin: ev.origin, plan: ev.plan, planRev: 1, contextHash: ev.contextHash, state: "running", nodes, order,
    attempts: {}, waits: {}, actions: {}, merges: {}, delivered: {},
    budget: { launches: ev.plan.launchBudget, launchesUsed: 0, pings: ev.plan.pingBudget, pingsUsed: 0 },
    profiles: pinned, usage: { ...ZERO },
  };
}

function setStatus(n: Node, status: Node["status"], reason?: string) {
  n.status = status;
  n.reason = reason;
}

const ZERO: Usage = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: 0, turns: 0, pricedTurns: 0 };
function addUsage(to: Usage | undefined, u: TurnUsage): Usage {
  const t = to ?? { ...ZERO };
  return { inputTokens: t.inputTokens + (u.inputTokens ?? 0), cachedInputTokens: t.cachedInputTokens + (u.cachedInputTokens ?? 0), outputTokens: t.outputTokens + (u.outputTokens ?? 0),
    costUsd: t.costUsd + (u.costUsd ?? 0), turns: t.turns + 1, pricedTurns: t.pricedTurns + (u.costUsd != null ? 1 : 0) };
}

/** A turn is still active while the seat runs or waits on a tool permission. */
const midTurn = (f: Flow, n: Node) => n.status === "running" || (n.status === "needs_input" && openPermissions(f, n.spec.id).length > 0);

/** The turn ended: permissions it was waiting on are moot, and its usage counts once. */
function endTurn(f: Flow, a: Attempt, turnId: string, usage?: TurnUsage) {
  a.turnId = turnId;
  for (const p of openPermissions(f, a.nodeId)) { p.status = "superseded"; p.resolution = "The turn ended first."; }
  if (!usage) return;
  a.usage = addUsage(a.usage, usage);
  f.nodes[a.nodeId].usage = addUsage(f.nodes[a.nodeId].usage, usage);
  f.usage = addUsage(f.usage, usage);
}

function resumeIfClear(f: Flow, nodeId: string) {
  const n = f.nodes[nodeId];
  if (n.status === "needs_input" && !openPermissions(f, nodeId).length) setStatus(n, "running");
}

const permitOfOp = (f: Flow, opKey: string) => Object.values(f.actions).find((x) => x.permission?.opKey === opKey);
function reopenPermission(f: Flow, act: Action, why: string) {
  act.status = "open";
  act.version += 1;
  act.resolution = undefined;
  act.permission!.opKey = undefined;
  setStatus(f.nodes[act.nodeId], "needs_input", `${act.question}. ${why} Answer again, or in Paseo.`);
}

const attemptOfOp = (f: Flow, opKey: string) => Object.values(f.attempts).find((a) => a.opKey === opKey);
const attemptOfAgent = (f: Flow, agentId: string) => Object.values(f.attempts).filter((a) => a.agentId === agentId).sort((a, b) => b.n - a.n)[0];
const lastAgent = (f: Flow, n: Node) => [...n.attempts].reverse().map((id) => f.attempts[id].agentId).find(Boolean);

function openAction(f: Flow, nodeId: string, attemptId: string, question: string, options: string[], multi: boolean): Action {
  const prior = Object.values(f.actions).filter((a) => a.nodeId === nodeId);
  for (const a of prior) if (a.status === "open") a.status = "superseded";
  const version = prior.length + 1;
  const act: Action = { id: `${nodeId}-q${version}`, attemptId, nodeId, question, options, multi, version, status: "open" };
  f.actions[act.id] = act;
  return act;
}

function delivered(f: Flow, mergeId: string, receipt: string) {
  const m = f.merges[mergeId];
  m.status = "delivered";
  m.receipt = receipt;
  for (const [id, rev] of Object.entries(m.basis)) f.delivered[id] = Math.max(f.delivered[id] ?? 0, rev);
}

function markStale(f: Flow, nodeId: string) {
  for (const m of Object.values(f.merges)) if (m.status === "preview" && nodeId in m.basis && m.basis[nodeId] !== f.nodes[nodeId].outputRev) m.status = "stale";
}

function upstream(f: Flow, id: string, seen = new Set<string>()): Set<string> {
  for (const d of f.nodes[id].spec.needs) if (!seen.has(d)) { seen.add(d); upstream(f, d, seen); }
  return seen;
}
function downstream(f: Flow, id: string, seen = new Set<string>()): Set<string> {
  for (const n of Object.values(f.nodes)) if (n.spec.needs.includes(id) && !seen.has(n.spec.id)) { seen.add(n.spec.id); downstream(f, n.spec.id, seen); }
  return seen;
}
function upstreamArtifacts(f: Flow, gateId: string) {
  const snap: Record<string, { rev: number; digest: string }> = {};
  for (const id of upstream(f, gateId)) { const a = f.nodes[id].artifact; if (a) snap[id] = { rev: a.rev, digest: a.digest }; }
  return snap;
}

/** An approved gate whose upstream artifact changed is reopened, and the work after it stops until you approve again. */
function reopenGates(f: Flow, changedId: string) {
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
    openAction(f, g.spec.id, "", `${g.spec.task} (input changed: ${changedId} r${a.rev}, ${a.digest})`, [APPROVE, REJECT], false);
    setStatus(g, "needs_input", `${changedId} changed after approval (now r${a.rev}, ${a.digest}). Approve again.`);
  }
}

function startWait(f: Flow, nodeId: string, condition: string, now: number, jobHandle?: string, every = CHECK_EVERY) {
  const id = `${nodeId}-wait`;
  f.waits[id] = { id, nodeId, condition, jobHandle, every, backoff: every, nextCheckAt: now, remote: "unknown", checks: 0 };
  setStatus(f.nodes[nodeId], "waiting", `${condition}. No model slot while waiting.`);
}

/** Deterministic jitter in [0, 0.5) minutes so retries of many waits do not align. */
function jitter(id: string, n: number) {
  let h = 2166136261;
  for (const c of `${id}:${n}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h >>> 0) % 30) / 60;
}

function dueChecks(f: Flow, now: number, out: Command[]) {
  // Monitoring continues while paused; cancel removed the waits.
  for (const w of Object.values(f.waits)) {
    if (w.inflight || w.nextCheckAt > now) continue;
    w.inflight = `${f.id}:${w.id}:check:${w.checks + 1}`;
    out.push({ kind: "check", opKey: w.inflight, flowId: f.id, waitId: w.id, jobHandle: w.jobHandle });
  }
}

function applyCheck(f: Flow, w: Wait, ev: Extract<EngineEvent, { type: "wait.checked" }>, now: number) {
  const n = f.nodes[w.nodeId];
  w.inflight = undefined;
  w.checks += 1;
  if (!ev.ok) {
    w.backoff = Math.min(w.backoff * 2, MAX_BACKOFF);
    w.nextCheckAt = now + w.backoff + jitter(w.id, w.checks);
    setStatus(n, "unknown", `Status unknown: the last check failed${w.lastOkAt != null ? `; last good check at minute ${w.lastOkAt}` : ""}. Unknown is not success. Next check in ${w.backoff} min.`);
    return;
  }
  w.backoff = w.every;
  w.lastOkAt = now;
  w.nextCheckAt = now + w.every;
  if (ev.lease) w.lease = ev.lease;
  if (ev.progress != null && ev.progress !== w.lastProgress?.value) w.lastProgress = { value: ev.progress, at: now };
  w.remote = ev.remote ?? "running";
  if (w.remote === "succeeded") { delete f.waits[w.id]; setStatus(n, "done"); return; }
  if (w.remote === "failed") { delete f.waits[w.id]; setStatus(n, "failed", "The remote job reported failure."); return; }
  const stalled = w.lastProgress && now - w.lastProgress.at >= NO_PROGRESS_WARN;
  const held = w.lease && !w.lease.mine ? ` Lock held by ${w.lease.holder}.` : "";
  setStatus(n, "waiting", stalled ? `No progress for ${Math.round(now - w.lastProgress!.at)} min while checks succeed: the job may be stalled.${held}` : `${w.condition}.${held}`);
}

function needsMet(f: Flow, n: Node): "met" | "blocked" | "dead" {
  let met = true;
  for (const d of n.spec.needs) {
    const p = f.nodes[d];
    if (p.status === "done") continue;
    if (TERMINAL.includes(p.status) && !p.spec.required) continue;
    if (TERMINAL.includes(p.status)) return "dead";
    met = false;
  }
  return met ? "met" : "blocked";
}

function schedule(f: Flow, now: number, out: Command[]) {
  if (f.state === "cancelled") return;
  // One pass in topological order: a join settles before its successors are visited.
  for (const id of f.order) {
    const n = f.nodes[id];
    if (n.status !== "blocked") continue;
    const m = needsMet(f, n);
    if (m === "dead") { n.reason = `A required step before ${id} failed. Choose a labeled partial merge or retry it.`; continue; }
    if (m === "blocked") continue;
    if (n.spec.kind === "join") setStatus(n, "done");
    else if (n.spec.kind === "gate") {
      openAction(f, id, "", n.spec.task, [APPROVE, REJECT], false);
      setStatus(n, "needs_input", "Your authorization is required.");
    } else if (n.spec.kind === "adapter") startWait(f, id, n.spec.task, now);
    else setStatus(n, "ready");
  }
  if (f.state === "running") dispatch(f, out);
  dueChecks(f, now, out); // a new wait is checked at once, not at the next tick
  if (Object.values(f.nodes).every((n) => TERMINAL.includes(n.status))) f.state = "done";
}

function dispatch(f: Flow, out: Command[]) {
  let free = f.plan.maxActive - Object.values(f.nodes).filter((n) => holdsSlot(f, n)).length;
  for (const id of f.order) {
    if (free <= 0) break;
    const n = f.nodes[id];
    if (n.status !== "ready" || n.spec.kind !== "seat") continue;
    const agentId = lastAgent(f, n);
    if (n.pendingSend && agentId) {
      // A follow-up or an answer is another attempt on the same session.
      const a = newAttempt(f, id, "send", n.pendingSend.opKey, { agentId, text: n.pendingSend.text });
      out.push({ kind: "send", opKey: a.opKey, flowId: f.id, attemptId: a.id, agentId, text: n.pendingSend.text });
      n.pendingSend = undefined;
      setStatus(n, "running");
      free -= 1;
      continue;
    }
    if (f.budget.launchesUsed >= f.budget.launches) { n.reason = `Launch budget used (${f.budget.launches}).`; continue; }
    const profile = Object.values(f.profiles).find((p) => p.id === n.spec.profile)!;
    const a = newAttempt(f, id, "launch", `${f.id}:${id}#${n.attempts.length + 1}:launch`, {});
    f.budget.launchesUsed += 1;
    setStatus(n, "launching");
    out.push({ kind: "launch", opKey: a.opKey, flowId: f.id, attemptId: a.id, profile, brief: briefFor(f, id), metadata: { "flow.id": f.id, "flow.attempt": a.id, "flow.op": a.opKey } });
    free -= 1;
  }
}

function newAttempt(f: Flow, nodeId: string, via: Attempt["via"], opKey: string, extra: Partial<Attempt>): Attempt {
  const n = f.nodes[nodeId];
  const k = n.attempts.length + 1;
  const profile = Object.values(f.profiles).find((p) => p.id === n.spec.profile)!;
  const a: Attempt = { id: `${nodeId}#${k}`, nodeId, n: k, profile: `${profile.id}@v${profile.v}`, via, opKey, ...extra };
  f.attempts[a.id] = a;
  n.attempts.push(a.id);
  return a;
}

function briefFor(f: Flow, id: string) {
  const n = f.nodes[id];
  const from = [...n.spec.needs, ...(n.spec.forkOf ? [n.spec.forkOf] : [])];
  const inputs = from.map((d) => f.nodes[d].artifact).filter(Boolean).map((a) => `${a!.uri}@${a!.rev} (${a!.digest})`);
  return [`Goal: ${f.plan.goal}`, `Your task: ${n.spec.task}`, `Done when: ${f.plan.done}`, inputs.length ? `Inputs: ${inputs.join(", ")}` : "", "Report observable work and evidence. An explicit lack of evidence is a valid result."].filter(Boolean).join("\n");
}
