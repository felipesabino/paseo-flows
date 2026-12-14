// Scheduling: settle blocked steps in topological order, then fill free model slots.
import type { Attempt, Command, Flow, Node } from "../../shared/domain";
import { holdsSlot, TERMINAL } from "../../shared/domain";
import { APPROVE, lastAgent, openAction, REJECT, setStatus } from "./nodes";
import { dueChecks, startWait } from "./waits";
import { refreshGates, releaseHold } from "./stops";

export function needsMet(f: Flow, n: Node): "met" | "blocked" | "dead" {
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

export function schedule(f: Flow, now: number, out: Command[]) {
  if (f.state === "cancelled") return;
  // One pass in topological order: a join settles before its successors are visited.
  for (const id of f.order) {
    const n = f.nodes[id];
    if (n.status !== "blocked") continue;
    const m = needsMet(f, n);
    if (m === "dead") { n.reason = `A required step before ${id} failed. Choose a labeled partial merge or retry it.`; continue; }
    if (m === "blocked") continue;
    const hold = releaseHold(f, id);
    if (n.spec.kind === "join") setStatus(n, "done");
    else if (n.spec.kind === "gate") {
      openAction(f, id, "", n.spec.task, [APPROVE, REJECT], false);
      setStatus(n, "needs_input", hold ?? "Your authorization is required.");
    } else if (hold) n.reason = hold; // a step after a gate does not start while the release is blocked
    else if (n.spec.kind === "adapter") startWait(f, id, n.spec.task, now);
    else setStatus(n, "ready");
  }
  if (f.state === "running") dispatch(f, out);
  dueChecks(f, now, out); // a new wait is checked at once, not at the next tick
  refreshGates(f);
  if (Object.values(f.nodes).every((n) => TERMINAL.includes(n.status))) f.state = "done";
}

export function dispatch(f: Flow, out: Command[]) {
  let free = f.plan.maxActive - Object.values(f.nodes).filter((n) => holdsSlot(f, n)).length;
  for (const id of f.order) {
    if (free <= 0) break;
    const n = f.nodes[id];
    if (n.status !== "ready" || n.spec.kind !== "seat") continue;
    const hold = releaseHold(f, id);
    if (hold) { n.reason = hold; continue; }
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

export function newAttempt(f: Flow, nodeId: string, via: Attempt["via"], opKey: string, extra: Partial<Attempt>): Attempt {
  const n = f.nodes[nodeId];
  const k = n.attempts.length + 1;
  const profile = Object.values(f.profiles).find((p) => p.id === n.spec.profile)!;
  const a: Attempt = { id: `${nodeId}#${k}`, nodeId, n: k, profile: `${profile.id}@v${profile.v}`, via, opKey, ...extra };
  f.attempts[a.id] = a;
  n.attempts.push(a.id);
  return a;
}

export function briefFor(f: Flow, id: string) {
  const n = f.nodes[id];
  const from = [...n.spec.needs, ...(n.spec.forkOf ? [n.spec.forkOf] : [])];
  const inputs = from.map((d) => f.nodes[d].artifact).filter(Boolean).map((a) => `${a!.uri}@${a!.rev} (${a!.digest})`);
  return [`Goal: ${f.plan.goal}`, `Your task: ${n.spec.task}`, `Done when: ${f.plan.done}`, inputs.length ? `Inputs: ${inputs.join(", ")}` : "", "Report observable work and evidence. An explicit lack of evidence is a valid result."].filter(Boolean).join("\n");
}
