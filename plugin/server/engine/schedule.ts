// Scheduling: settle blocked steps in topological order, then fill free model slots.
import type { Attempt, Command, Flow, MergeDecision, Node } from "../../shared/domain";
import { holdsSlot, TERMINAL } from "../../shared/domain";
import { lastAgent, openAction, setStatus } from "./nodes";
import { gateOptions } from "./gates";
import { blinded, hideModel, isCandidateGate, ISOLATED_ACCESS, PROVIDER_CAPS, roleOf, seatBranches, SHIP_SCRIPT } from "../../shared/templates";
import { dueChecks, startWait } from "./waits";
import { refreshGates, releaseHold } from "./stops";
import { composeDelivery, mergeBasis, readyToMerge, seatBranch } from "../../shared/delivery";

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
      openAction(f, id, "", n.spec.task, gateOptions(f, n), false);
      setStatus(n, "needs_input", hold ?? "Your authorization is required.");
    } else if (hold) n.reason = hold; // a step after a gate does not start while the release is blocked
    else if (n.spec.kind === "adapter") startWait(f, id, n.spec.task, now);
    else setStatus(n, "ready");
  }
  if (f.state === "running") dispatch(f, out);
  dueChecks(f, now, out); // a new wait is checked at once, not at the next tick
  refreshGates(f);
  autoDeliver(f, out);
  if (f.state !== "done" && Object.values(f.nodes).every((n) => TERMINAL.includes(n.status))) {
    f.state = "done";
    if (shipAutoDelete(f, out)) { /* cleanup and branch deletion handled */ }
    else if (!readyToMerge(f)) cleanup(f, out);
  }
}

/** Deliver findings to the origin chat as soon as a seat produces output, with no human review step. All findings are accepted. */
function autoDeliver(f: Flow, out: Command[]) {
  if (f.state === "cancelled") return;
  const basis = mergeBasis(f);
  if (!Object.keys(basis).length) return;
  // Don't send while another delivery is in flight or uncertain.
  if (Object.values(f.merges).some((m) => m.status === "sending" || m.status === "uncertain")) return;
  // Don't retry a failed delivery for the same basis (a new seat output changes the basis and allows a fresh try).
  const sameBasis = (a: Record<string, number>, b: Record<string, number>) => { const ka = Object.keys(a); return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]); };
  if (Object.values(f.merges).some((m) => m.status === "failed" && sameBasis(m.basis, basis))) return;
  // Stale any existing previews.
  for (const m of Object.values(f.merges)) if (m.status === "preview") m.status = "stale";
  const mergeId = `m-auto-${Object.keys(f.merges).length + 1}`;
  const findings = Object.keys(basis).flatMap((s) => (f.nodes[s].findings ?? []).map((x) => x.id));
  const decisions: Record<string, MergeDecision> = Object.fromEntries(findings.map((id) => [id, "accept" as const]));
  f.merges[mergeId] = { id: mergeId, basis, decisions, status: "sending", tries: 1 };
  const m = f.merges[mergeId];
  m.opKey = `${f.id}:${mergeId}:deliver:${m.tries}`;
  out.push({ kind: "deliver", opKey: m.opKey, flowId: f.id, mergeId, agentId: f.origin.agentId, text: composeDelivery(f, basis, decisions) });
}

/** Archive the seat copies once the flow's output is delivered, or on cancel (committed work stays on their branches). Until
 *  then a follow-up or fork reaches a live copy. A done flow with a failed step keeps them for inspection, unless `force`
 *  (branch deletion). The key counts attempts, so a flow reopened by a follow-up or fork gets a new cleanup when it ends. */
export function cleanup(f: Flow, out: Command[], force = false) {
  const launched = Object.values(f.attempts).filter((a) => a.via === "launch" && ISOLATED_ACCESS.includes(f.profiles[a.profile]?.access ?? ""));
  if (!launched.length || (!force && f.state === "done" && Object.values(f.nodes).some((n) => n.status === "failed"))) return;
  f.archived = [...new Set([...(f.archived ?? []), ...launched.map((a) => a.id)])];
  out.push({ kind: "cleanup", opKey: `${f.id}:cleanup:${Object.keys(f.attempts).length}`, flowId: f.id });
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
    // An isolated seat runs in its own copy; the adapter must create it or refuse the launch.
    // The copy starts from the picked candidate, else the one isolated step it needs (e.g. recheck from fix), else the step it forks.
    const copyOf = (id: string) => f.nodes[id].attempts.filter((x) => f.attempts[x].via === "launch" && ISOLATED_ACCESS.includes(f.profiles[f.attempts[x].profile]?.access ?? "")).at(-1);
    const picked = n.spec.needs.map((d) => f.nodes[d].selected).find((s): s is string => !!s && s in f.nodes);
    const isoNeeds = n.spec.needs.filter((d) => f.nodes[d].status === "done" && !blinded(f, d) && copyOf(d)); // a blind candidate never seeds a copy
    const base = picked ?? (isoNeeds.length === 1 ? isoNeeds[0] : undefined) ?? n.spec.forkOf;
    const from = base && copyOf(base);
    const isolation = ISOLATED_ACCESS.includes(profile.access) ? { isolation: { access: profile.access, key: `${f.id}/${a.id}`, ...(from ? { from: `${f.id}/${from}` } : {}) } } : {};
    // A seat judging blind candidates gets their diffs from Flows, never their commits (issue 30).
    const blindDiffs = n.spec.needs.filter((d) => blinded(f, d) && f.nodes[d].artifact).flatMap((d) => {
      const at = f.nodes[d].attempts.filter((x) => f.attempts[x].via === "launch").at(-1);
      return at && ISOLATED_ACCESS.includes(f.profiles[f.attempts[at].profile]?.access ?? "") ? [{ label: d, key: `${f.id}/${at}` }] : [];
    });
    out.push({ kind: "launch", opKey: a.opKey, flowId: f.id, attemptId: a.id, profile, brief: briefFor(f, id), metadata: { "flow.id": f.id, "flow.attempt": a.id, "flow.op": a.opKey }, ...isolation, ...(blindDiffs.length ? { blindDiffs } : {}) });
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

/** A git object name (7-40 hex, at least one letter), as a candidate names its commit. */
const COMMIT = /\b(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/g;

/** A seat's own done criterion, if the plan gives one, then the flow's, labelled so a seat does not take it as its own. */
const doneLines = (f: Flow, s: Flow["nodes"][string]["spec"]) => [
  `Your task: ${s.task}`,
  s.done ? `Your step is done when: ${s.done}` : "",
  s.check ? `Deliverable: ${s.check.deliverable}. Verify: ${s.check.verify}` : "",
  `The whole flow is done when: ${f.plan.done}`,
  s.check ? "Commit your deliverable on this branch and leave the working tree clean before you report." : "",
];
/**
 * A profile's instructions, pinned with the flow's version of it. Arena candidates get none: they must get the same brief,
 * so the comparison is fair. The Profiles screen says so.
 */
const instructionLine = (f: Flow, n: Flow["nodes"][string]) => {
  const p = Object.values(f.profiles).find((x) => x.id === n.spec.profile);
  return p?.instructions && !n.spec.role?.startsWith("candidate@") ? `Profile instructions (${p.id}@v${p.v}): ${p.instructions}` : "";
};

export function briefFor(f: Flow, id: string) {
  const n = f.nodes[id];
  const from = [...n.spec.needs, ...(n.spec.forkOf ? [n.spec.forkOf] : [])];
  const role = roleOf(f.plan, n.spec);
  if (role) return roleBrief(f, id, role, from);
  // A seat cannot read flows:// URIs: give it each input's summary, findings and branch, so a checker sees the evidence.
  const inputs = from.map((d) => f.nodes[d]).filter((x) => x.artifact).flatMap((x) => {
    const branch = seatBranch(f, x.spec.id);
    return [
      `${x.spec.id} r${x.artifact!.rev}${branch ? ` (branch ${branch})` : ""}${x.summary ? `: ${x.summary}` : ""}`,
      ...(x.findings ?? []).map((g) => `- ${g.id}: ${g.claim}${g.sources.length ? ` Sources: ${g.sources.join(", ")}.` : ""}${g.limits ? ` Limits: ${g.limits}` : ""}`),
    ];
  });
  return [`Goal: ${f.plan.goal}`, ...doneLines(f, n.spec), inputs.length ? `Inputs:\n${inputs.join("\n")}` : "", instructionLine(f, n), "Report observable work and evidence. An explicit lack of evidence is a valid result."].filter(Boolean).join("\n");
}

/**
 * A template seat's brief. It carries its inputs' summaries and findings, since a seat cannot read flows:// URIs.
 * A done selection gate passes on only the candidate it selected. A candidate not yet selected appears under its label
 * only: never its profile, provider or model. The pstack instruction goes only to providers that have pstack.
 */
function roleBrief(f: Flow, id: string, role: NonNullable<ReturnType<typeof roleOf>>, from: string[]) {
  const n = f.nodes[id];
  const provider = Object.values(f.profiles).find((p) => p.id === n.spec.profile)?.provider ?? "";
  const pstack = role.pstack && PROVIDER_CAPS[provider]?.includes("pstack") ? ` ${role.pstack}` : "";
  const sources = from.flatMap((d) => (isCandidateGate(f.nodes, f.nodes[d].spec) ? (f.nodes[d].selected ? [f.nodes[d].selected!] : []) : [d]));
  const inputs = sources.map((d) => f.nodes[d]).filter((x) => x.artifact).flatMap((x) => {
    // A blind candidate's own text could name its model or point at its commits (trailers): hide both.
    const t = blinded(f, x.spec.id) ? (s: string) => hideModel(s).replace(COMMIT, "[commit]") : (s: string) => s;
    return [
      `${blinded(f, x.spec.id) ? "Candidate " : ""}${x.spec.id} r${x.artifact!.rev} (${x.artifact!.digest})${x.summary ? `: ${t(x.summary)}` : ""}`,
      ...(x.findings ?? []).map((g) => t(`- ${g.id}: ${g.claim}${g.repro ? ` (repro: ${g.repro}; expected: ${g.expected ?? "?"}; actual: ${g.actual ?? "?"})` : ""}`)),
    ];
  });
  return [`Goal: ${f.plan.goal}`, `Role ${role.id}@v${role.v}: ${role.brief}${pstack}`, ...doneLines(f, n.spec),
    inputs.length ? `Inputs:\n${inputs.join("\n")}` : "", instructionLine(f, n), "Report observable work and evidence. An explicit lack of evidence is a valid result."].filter(Boolean).join("\n");
}

/** Shared helper: request branch deletion. Called from reduce (user request) and schedule (ship auto-delete). */
export function deleteBranches(f: Flow, list: string[], out: Command[]) {
  const n = (f.branches?.n ?? 0) + 1;
  f.branches = { status: "deleting", list, n, opKey: `${f.id}:delete-branches:${n}` };
  cleanup(f, out, true);
  out.push({ kind: "delete_branches", opKey: f.branches.opKey, flowId: f.id, branches: list });
}

/** After a successful ship flow (every node done, at least one adapter runs SHIP_SCRIPT), auto-delete seat branches. */
function shipAutoDelete(f: Flow, out: Command[]): boolean {
  if (!Object.values(f.nodes).every((n) => n.status === "done")) return false;
  if (!Object.values(f.nodes).some((n) => n.spec.kind === "adapter" && typeof n.spec.adapter === "object" && n.spec.adapter.script === SHIP_SCRIPT)) return false;
  const list = seatBranches(f);
  if (!list.length) return false;
  deleteBranches(f, list, out);
  return true;
}
