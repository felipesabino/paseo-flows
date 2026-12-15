// Pure engine step: (state, event) -> new state + commands for the outbox. No I/O, no clock reads.
import type { Command, EngineEvent, EngineState, Flow, Node, Profile } from "../../shared/domain";
import { holdsSlot, openBlockers, PlanNodeSchema, TERMINAL } from "../../shared/domain";
import { checkPlan } from "./plan";
import { composeDelivery, mergeBasis } from "../../shared/delivery";
import { delivered, markStale, reopenGates, retryGate, upstreamArtifacts } from "./gates";
import { ALLOW, APPROVE, attemptOfAgent, attemptOfOp, DENY, endTurn, lastAgent, midTurn, openAction, permitOfOp, reopenPermission, REJECT, resumeIfClear, setStatus, ZERO } from "./nodes";
import { cleanup, schedule } from "./schedule";
import { applyCheck, checkNow, dueChecks, startWait } from "./waits";
import { blinded, seatBranches } from "../../shared/templates";
import { buildReworkPair } from "../../shared/rework";
import { afterCheck, answerBlocker, closeBlockers, judgeCheck, releaseHold } from "./stops";

export { ALLOW, APPROVE, DENY, REJECT };
export type StepResult = { state: EngineState; commands: Command[]; rejected?: string };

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
      closeBlockers(f, state.now, "Flow cancelled");
      cleanup(f, out);
      break;

    case "node.forked":
    case "node.added": {
      const why = addSeat(f, ev.node, ev.type === "node.forked");
      if (why) return reject(why);
      break;
    }
    case "node.retry": {
      const why = retryGate(f, ev.nodeId, ev.reason);
      if (why) return reject(why);
      break;
    }
    case "node.rework": {
      const pair = buildReworkPair(f, ev.nodeId, ev.note);
      if (!pair.ok) return reject(pair.reason);
      const fixErr = addSeat(f, pair.fix, true);
      if (fixErr) return reject(fixErr);
      const recheckErr = addSeat(f, pair.recheck, true);
      if (recheckErr) return reject(recheckErr);
      if (f.nodes[ev.nodeId].spec.kind === "gate") {
        // Reopen the rejected gate behind the new recheck seat and recompute topological order.
        const g = f.nodes[ev.nodeId];
        const nextSpec = { ...g.spec, needs: [...g.spec.needs, pair.recheck.id] };
        const plan = { ...f.plan, nodes: f.plan.nodes.map((x) => (x.id === g.spec.id ? nextSpec : x)) };
        const check = checkPlan(plan, Object.values(f.profiles));
        if (!check.ok) return reject(check.errors.join(" "));
        f.plan = plan;
        f.order = check.order;
        g.spec = nextSpec;
        const retryErr = retryGate(f, ev.nodeId, `Reopened for rework round ${pair.round}: waiting on ${pair.recheck.id}.`);
        if (retryErr) return reject(retryErr);
      }
      break;
    }

    case "attempt.launched": {
      const a = f.attempts[ev.attemptId];
      if (!a) return reject(`Unknown attempt ${ev.attemptId}.`);
      a.agentId = ev.agentId;
      if (ev.mode) a.mode = ev.mode;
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
      else if (f.branches?.opKey === ev.opKey) Object.assign(f.branches, { status: "refused", detail: ev.error });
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
      endTurn(f, a, ev.turnId, ev.usage, ev.via);
      if (ev.outcome === "completed" && ev.artifact && ev.predicateMet) {
        if (ev.repo && !ev.repo.committed) {
          a.result = { kind: "failed", detail: ev.repo.detail ?? "artifact not committed" };
          setStatus(n, "failed", ev.repo.detail ?? `The artifact is not committed on the seat branch.`);
          break;
        }
        if (ev.repo && !ev.repo.clean) {
          a.result = { kind: "failed", detail: ev.repo.detail ?? "working tree not clean" };
          setStatus(n, "failed", ev.repo.detail ?? "The seat's working tree has uncommitted changes.");
          break;
        }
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
        if (ev.findings) n.findings = ev.findings;
        if (ev.summary) n.summary = ev.summary;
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
      endTurn(f, a, ev.turnId, ev.usage, ev.via);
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
      if (act.blocker) {
        const why = answerBlocker(f, act, ev.choice, state.now);
        if (why) return reject(why);
        break;
      }
      if (n.spec.kind === "gate") {
        // Approval is a choice, never parsed from free text, and it is tied to the exact upstream artifacts.
        // A selection gate takes a candidate label from its options, never parsed from free text.
        if (n.spec.select ? !ev.choice || !act.options.includes(ev.choice) : ev.choice !== APPROVE && ev.choice !== REJECT)
          return reject(n.spec.select ? `Pick one of ${act.options.filter((o) => o !== REJECT).join(", ") || "no candidate"}, or ${REJECT} for no winner.` : `Choose ${APPROVE} or ${REJECT}.`);
        if (ev.choice !== REJECT && openBlockers(f).length) return reject(`${releaseHold(f, act.nodeId)} The gate cannot be approved until a check clears it.`);
        act.status = "answered";
        if (ev.choice !== REJECT) { n.approval = upstreamArtifacts(f, act.nodeId); n.selected = n.spec.select ? ev.choice : undefined; setStatus(n, "done", n.selected ? `You picked ${n.selected}.` : undefined); }
        else setStatus(n, "failed", n.spec.select ? `No winner${ev.text ? `: ${ev.text}` : "."}` : `You declined the gate${ev.text ? `: ${ev.text}` : "."}`);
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
      const copy = n.attempts.filter((x) => f.attempts[x].via === "launch").at(-1);
      if (copy && f.archived?.includes(copy)) return reject(`The copy of ${ev.nodeId} was archived after the merge. Fork it instead: the fork starts from its branch.`);
      if (blinded(f, ev.nodeId)) return reject(`${ev.nodeId} is a candidate: no follow-up before the selection.`);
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
      applyCheck(f, w, judgeCheck(f, w, ev, state.now), state.now);
      afterCheck(f, w.nodeId);
      break;
    }
    case "wait.check_now": {
      const w = f.waits[ev.waitId];
      if (!w) return reject(`The wait ${ev.waitId} has already finished.`);
      checkNow(w, state.now);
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
    case "branches.delete_requested": {
      // Issue 31: only a finished flow; the list is fixed now, so the adapter deletes exactly what you confirmed.
      if (f.state !== "done" && f.state !== "cancelled") return reject("Finish or cancel the flow before you delete its seat branches.");
      const list = seatBranches(f);
      if (!list.length) return reject("This flow has no seat branches.");
      if (f.branches?.status === "deleting") break;
      const n = (f.branches?.n ?? 0) + 1;
      f.branches = { status: "deleting", list, n, opKey: `${f.id}:delete-branches:${n}` };
      cleanup(f, out, true); // a checked-out copy blocks its branch deletion; the outbox runs in order
      out.push({ kind: "delete_branches", opKey: f.branches.opKey, flowId: f.id, branches: list });
      break;
    }
    case "branches.deleted": {
      if (f.branches?.opKey !== ev.opKey) return reject(`No branch deletion ${ev.opKey}.`);
      Object.assign(f.branches, { status: "deleted", deleted: ev.deleted, detail: undefined });
      break;
    }
    case "merge.receipt": {
      const m = Object.values(f.merges).find((x) => x.opKey === ev.opKey);
      if (!m) return reject(`No merge for operation ${ev.opKey}.`);
      if (m.status !== "delivered") delivered(f, m.id, ev.receipt);
      if (f.state === "done" && !Object.keys(mergeBasis(f)).length) cleanup(f, out); // all output delivered: archive the copies now
      break;
    }
  }
  schedule(f, state.now, out);
  return { state, commands: out };
}

// ---------- helpers ----------
/** Add a seat (forked or newly added) in a new plan revision. A fork edge is history; it never orders execution. */
function addSeat(f: Flow, raw: unknown, isFork: boolean): string | undefined {
  const parsed = PlanNodeSchema.safeParse(raw);
  if (!parsed.success) return `Invalid ${isFork ? "fork" : "step"}: ${parsed.error.issues[0]?.message}`;
  const spec = parsed.data;
  if (isFork && !spec.forkOf) return "A fork must name the step it comes from.";
  if (spec.forkOf && blinded(f, spec.forkOf)) return `${spec.forkOf} is a candidate: no fork before the selection.`;
  if (f.state === "cancelled") return "The flow is cancelled.";
  // A script step is checked and pinned only at launch; a new node must not add an unpinned one.
  if (spec.kind !== "seat") return "Only a seat can be forked or added.";
  const plan = { ...f.plan, nodes: [...f.plan.nodes, spec] };
  const check = checkPlan(plan, Object.values(f.profiles));
  if (!check.ok) return check.errors.join(" ");
  f.plan = plan;
  f.order = check.order;
  f.planRev += 1;
  f.nodes[spec.id] = { spec, status: "blocked", attempts: [], outputRev: 0 };
  if (f.state === "done") f.state = "running";
  return undefined;
}

function createFlow(id: string, ev: Extract<EngineEvent, { type: "flow.created" }>, order: string[]): Flow {
  const latest = new Map<string, Profile>();
  for (const p of ev.profiles) if ((latest.get(p.id)?.v ?? 0) < p.v) latest.set(p.id, p);
  const pinned: Record<string, Profile> = {};
  for (const p of latest.values()) pinned[`${p.id}@v${p.v}`] = p;
  const nodes: Record<string, Node> = {};
  for (const spec of ev.plan.nodes) nodes[spec.id] = { spec, status: "blocked", attempts: [], outputRev: 0 };
  return {
    id, origin: ev.origin, plan: ev.plan, planRev: 1, contextHash: ev.contextHash, state: "running", nodes, order,
    attempts: {}, waits: {}, actions: {}, blockers: {}, merges: {}, delivered: {},
    budget: { launches: ev.plan.launchBudget, launchesUsed: 0, pings: ev.plan.pingBudget, pingsUsed: 0 },
    profiles: pinned, usage: { ...ZERO },
  };
}
