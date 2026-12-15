// Rework: fix-and-recheck seat pair after a verifier reject or a gate REJECT, capped at MAX_REWORK_ROUNDS per step.
import type { Finding, Flow, Node, PlanNode } from "./domain";
import { TERMINAL } from "./domain";
import { blinded } from "./templates";

/** Maximum fix-and-recheck rounds allowed per target step (D2). */
export const MAX_REWORK_ROUNDS = 2;

const REVIEW_ROLES = new Set(["verification", "review"]);
const isVerifierLike = (f: Flow, n: Node) => {
  if (n.spec.kind !== "seat") return false;
  if (n.spec.rework?.role === "recheck") return true;
  if (n.spec.role?.startsWith("verifier@") || n.spec.role?.startsWith("reproducer@") || n.spec.role?.startsWith("reviewer@")) return true;
  const p = Object.values(f.profiles).find((x) => x.id === n.spec.profile);
  return !!p && REVIEW_ROLES.has(p.role);
};

/** Machine-readable reject signal on a seat's findings. */
export const hasRejectFinding = (n: Node | undefined): boolean =>
  !!n && (n.findings ?? []).some((x) => x.verdict === "rejected");

/** A verifier (or checker) seat rejected the work via a finding verdict or predicateMet: false. */
export const isRejectedVerifier = (n: Node | undefined): boolean =>
  !!n &&
  n.spec.kind === "seat" &&
  (hasRejectFinding(n) || (n.status === "failed" && n.reason === "The done predicate is not met."));

/** A gate was rejected by the human (reduce.ts sets status to failed). */
export const isRejectedGate = (n: Node | undefined): boolean =>
  !!n && n.spec.kind === "gate" && n.status === "failed";

/** The root target step that owns the rework round cap for a chain (V1, V1-recheck-1 -> V1). */
export const reworkTarget = (f: Flow, nodeId: string): string =>
  f.nodes[nodeId]?.spec.rework?.target ?? nodeId;

/** Number of rework rounds already created for `target`. */
export const reworkRounds = (f: Flow, target: string): number =>
  new Set(Object.values(f.nodes).filter((n) => n.spec.rework?.target === target).map((n) => n.spec.rework!.round)).size;

export type ReworkStatus =
  | { kind: "none" }
  | { kind: "ready"; target: string; round: number; max: number; authorId: string; verifierId: string; fixId: string; recheckId: string; trigger: "verifier" | "gate" }
  | { kind: "in_progress"; target: string; round: number; max: number; fixId: string; recheckId: string }
  | { kind: "completed"; target: string; round: number; max: number; recheckId: string; passed: boolean }
  | { kind: "capped"; target: string; rounds: number; max: number }
  | { kind: "unavailable"; reason: string };

/** Collect direct upstream seat IDs for a node, expanding selection gates and joins one hop. */
function upstreamSeats(f: Flow, nodeId: string): string[] {
  const n = f.nodes[nodeId];
  if (!n) return [];
  const seats: string[] = [];
  const push = (id: string) => {
    if (f.nodes[id]?.spec.kind === "seat" && !seats.includes(id)) seats.push(id);
  };
  for (const depId of n.spec.needs) {
    const dep = f.nodes[depId];
    if (!dep) continue;
    if (dep.spec.kind === "seat") {
      push(depId);
    } else if (dep.spec.kind === "gate" && dep.selected) {
      push(dep.selected);
    } else if (dep.spec.kind === "join" || dep.spec.kind === "gate") {
      for (const sub of dep.spec.needs) {
        const sn = f.nodes[sub];
        if (sn?.spec.kind === "seat") push(sub);
        else if (sn?.spec.kind === "gate" && sn.selected) push(sn.selected);
      }
    }
  }
  return seats;
}

/** Find the author seat that a verifier seat checked (prefers a prior rework fix, else a picked/non-verifier seat). */
function authorOfVerifier(f: Flow, verifierId: string): string | undefined {
  const seats = upstreamSeats(f, verifierId);
  if (!seats.length) return undefined;
  const fix = [...seats].reverse().find((id) => f.nodes[id].spec.rework?.role === "fix");
  if (fix) return fix;
  const nonVerifier = seats.find((id) => !isVerifierLike(f, f.nodes[id]));
  return nonVerifier ?? seats[0];
}

function resolveSeats(f: Flow, nodeId: string): { ok: true; authorId: string; verifierId: string; verifierProfile: string; trigger: "verifier" | "gate" } | { ok: false; reason: string } {
  const n = f.nodes[nodeId];
  if (!n) return { ok: false, reason: `Unknown step ${nodeId}.` };

  if (n.spec.kind === "seat") {
    if (blinded(f, nodeId)) return { ok: false, reason: `${nodeId} is a candidate: no rework before the selection.` };
    const authorId = authorOfVerifier(f, nodeId) ?? nodeId;
    if (blinded(f, authorId)) return { ok: false, reason: `${authorId} is a candidate: no rework before the selection.` };
    const verifierProfile = n.spec.profile ?? f.nodes[authorId].spec.profile!;
    return { ok: true, authorId, verifierId: nodeId, verifierProfile, trigger: "verifier" };
  }

  if (n.spec.kind === "gate") {
    const seats = upstreamSeats(f, nodeId);
    if (!seats.length) return { ok: false, reason: `Gate ${nodeId} has no upstream seat to rework.` };
    // Prefer the most recent rework recheck, then a verifier-like seat, else the most recent upstream seat.
    const latestRecheck = [...seats].reverse().find((id) => f.nodes[id].spec.rework?.role === "recheck");
    const latestVerifier = latestRecheck ?? [...seats].reverse().find((id) => isVerifierLike(f, f.nodes[id]));
    if (latestVerifier) {
      const authorId = authorOfVerifier(f, latestVerifier) ?? latestVerifier;
      if (blinded(f, authorId) || blinded(f, latestVerifier)) {
        return { ok: false, reason: "Candidates are blind: reopen the gate instead of forking a candidate." };
      }
      return {
        ok: true,
        authorId,
        verifierId: latestVerifier,
        verifierProfile: f.nodes[latestVerifier].spec.profile ?? f.nodes[authorId].spec.profile!,
        trigger: "gate",
      };
    }
    const authorId = seats[seats.length - 1];
    if (blinded(f, authorId)) {
      return { ok: false, reason: "Candidates are blind: reopen the gate instead of forking a candidate." };
    }
    const verifierProf =
      Object.values(f.profiles).find((p) => p.role === "verification")?.id ??
      Object.values(f.profiles).find((p) => p.role === "review")?.id ??
      f.nodes[authorId].spec.profile!;
    return { ok: true, authorId, verifierId: authorId, verifierProfile: verifierProf, trigger: "gate" };
  }

  return { ok: false, reason: `Step ${nodeId} cannot trigger rework.` };
}

function uniqueId(f: Flow, prefix: string, suffix: string, extra = new Set<string>()): string {
  const maxPrefix = Math.max(1, 41 - suffix.length);
  const base = `${prefix.slice(0, maxPrefix)}${suffix}`;
  if (!f.nodes[base] && !extra.has(base)) return base;
  for (let i = 0; i < 26; i++) {
    const ch = "abcdefghijklmnopqrstuvwxyz"[i];
    const cand = `${prefix.slice(0, Math.max(1, 40 - suffix.length))}${suffix}${ch}`;
    if (!f.nodes[cand] && !extra.has(cand)) return cand;
  }
  return `${prefix.slice(0, Math.max(1, 37 - suffix.length))}${suffix}${Object.keys(f.nodes).length}`;
}

/** Inspect whether `nodeId` can start a fix-and-recheck rework round, is in progress, or hit the 2-round cap. */
export function reworkStatus(f: Flow, nodeId: string): ReworkStatus {
  const n = f.nodes[nodeId];
  if (!n || f.state === "cancelled") return { kind: "none" };
  const verifierReject = isRejectedVerifier(n);
  const gateReject = isRejectedGate(n);
  if (!verifierReject && !gateReject) return { kind: "none" };

  const target = reworkTarget(f, nodeId);
  const pairNodes = Object.values(f.nodes).filter((x) => x.spec.rework?.target === target);
  const latestRound = pairNodes.reduce((m, x) => Math.max(m, x.spec.rework!.round), 0);
  if (latestRound > 0) {
    const fix = pairNodes.find((x) => x.spec.rework?.round === latestRound && x.spec.rework?.role === "fix");
    const recheck = pairNodes.find((x) => x.spec.rework?.round === latestRound && x.spec.rework?.role === "recheck");
    if ((fix && !TERMINAL.includes(fix.status)) || (recheck && !TERMINAL.includes(recheck.status))) {
      return { kind: "in_progress", target, round: latestRound, max: MAX_REWORK_ROUNDS, fixId: fix?.spec.id ?? "", recheckId: recheck?.spec.id ?? "" };
    }
    // For a verifier seat that already spawned a recheck, direct subsequent rounds from the latest recheck seat.
    if (n.spec.kind === "seat" && recheck && n.spec.id !== recheck.spec.id) {
      return { kind: "completed", target, round: latestRound, max: MAX_REWORK_ROUNDS, recheckId: recheck.spec.id, passed: !isRejectedVerifier(recheck) };
    }
  }

  const rounds = reworkRounds(f, target);
  if (rounds >= MAX_REWORK_ROUNDS) return { kind: "capped", target, rounds, max: MAX_REWORK_ROUNDS };

  const seats = resolveSeats(f, nodeId);
  if (!seats.ok) return { kind: "unavailable", reason: seats.reason };

  const nextRound = rounds + 1;
  const fixId = uniqueId(f, target, `-fix-${nextRound}`);
  const recheckId = uniqueId(f, target, `-recheck-${nextRound}`, new Set([fixId]));
  return {
    kind: "ready",
    target,
    round: nextRound,
    max: MAX_REWORK_ROUNDS,
    authorId: seats.authorId,
    verifierId: seats.verifierId,
    fixId,
    recheckId,
    trigger: seats.trigger,
  };
}

function formatFindings(list: Finding[]): string {
  return list
    .map((x) => {
      const details = [
        x.repro ? `repro: ${x.repro}` : "",
        x.expected ? `expected: ${x.expected}` : "",
        x.actual ? `actual: ${x.actual}` : "",
        x.limits ? `limits: ${x.limits}` : "",
      ].filter(Boolean).join("; ");
      return `- ${x.id}: ${x.claim}${details ? ` (${details})` : ""}`;
    })
    .join("\n");
}

/** Build the fix seat (forkOf author, task = findings) and recheck seat (forkOf verifier, needs fix) for `nodeId`. */
export function buildReworkPair(
  f: Flow,
  nodeId: string,
  note?: string,
): { ok: true; target: string; round: number; fix: PlanNode; recheck: PlanNode } | { ok: false; reason: string } {
  if (f.state === "cancelled") return { ok: false, reason: "The flow is cancelled." };
  const n = f.nodes[nodeId];
  if (!n) return { ok: false, reason: `Unknown step ${nodeId}.` };

  const st = reworkStatus(f, nodeId);
  if (st.kind === "none") return { ok: false, reason: `Step ${nodeId} has no verifier reject or rejected gate.` };
  if (st.kind === "in_progress") return { ok: false, reason: `Rework round ${st.round} for ${st.target} is already in progress (${st.fixId} -> ${st.recheckId}).` };
  if (st.kind === "completed") return { ok: false, reason: `Rework round ${st.round} already ran (${st.recheckId}). Start the next round from ${st.recheckId}.` };
  if (st.kind === "capped") return { ok: false, reason: `Rework limit reached (${st.rounds} of ${st.max} rounds used for ${st.target}).` };
  if (st.kind === "unavailable") return { ok: false, reason: st.reason };

  const seats = resolveSeats(f, nodeId);
  if (!seats.ok) return { ok: false, reason: seats.reason };

  const author = f.nodes[st.authorId];
  const verifier = f.nodes[st.verifierId];
  const findingsSource = st.trigger === "gate" && st.verifierId !== st.authorId ? verifier : n;
  const rejected = (findingsSource.findings ?? []).filter((x) => x.verdict === "rejected");
  const allFindings = rejected.length ? rejected : (findingsSource.findings ?? []);
  const findingsBlock = allFindings.length ? formatFindings(allFindings) : "";

  const fixHeader = st.trigger === "gate"
    ? `Fix issues from rejected gate ${nodeId} (rework round ${st.round}/${st.max}): ${n.reason ?? n.spec.task}`
    : `Fix findings from ${nodeId} (rework round ${st.round}/${st.max}):`;
  const fixParts = [
    fixHeader,
    findingsBlock || (findingsSource.summary ? `Summary: ${findingsSource.summary}` : ""),
    note?.trim() ? `Additional guidance: ${note.trim()}` : "",
  ].filter(Boolean);

  const authorRole = author.spec.role && !author.spec.role.startsWith("candidate@") ? author.spec.role : undefined;
  const check = author.spec.check;
  const recheckCheck = verifier.spec.check ?? author.spec.check;

  const fix: PlanNode = {
    id: st.fixId,
    kind: "seat",
    profile: author.spec.profile,
    ...(authorRole ? { role: authorRole } : {}),
    task: fixParts.join("\n"),
    ...(author.spec.done ? { done: author.spec.done } : { done: `Address all findings from ${nodeId} and commit the fix with a clean tree.` }),
    ...(check ? { check } : {}),
    needs: [],
    forkOf: st.authorId,
    required: true,
    rework: { target: st.target, round: st.round, role: "fix" },
  };

  const recheckTaskParts = [
    `Recheck ${st.fixId} (rework round ${st.round}/${st.max}) for ${st.target}: rerun the checks on the fix branch and report each finding with verdict "passed" or "rejected".`,
    recheckCheck ? `Deliverable: ${recheckCheck.deliverable}. Verify: ${recheckCheck.verify}` : "",
  ].filter(Boolean);

  const recheck: PlanNode = {
    id: st.recheckId,
    kind: "seat",
    profile: seats.verifierProfile,
    ...(verifier.spec.role && !verifier.spec.role.startsWith("candidate@") ? { role: verifier.spec.role } : {}),
    task: recheckTaskParts.join(" "),
    ...(verifier.spec.done ? { done: verifier.spec.done } : { done: `Rerun checks on ${st.fixId} and report passed or rejected verdicts.` }),
    ...(recheckCheck ? { check: recheckCheck } : {}),
    needs: [st.fixId],
    forkOf: st.verifierId,
    required: true,
    rework: { target: st.target, round: st.round, role: "recheck" },
  };

  return { ok: true, target: st.target, round: st.round, fix, recheck };
}
