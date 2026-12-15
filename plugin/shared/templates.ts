// Arena and Interrogate as versioned plan generators. They emit ordinary plan nodes (seats, joins, gates); the engine
// knows no template. Roles are pinned "id@vN" in the plan, so a running flow never changes under you.
import type { Capability, Flow, Plan, PlanNode, Profile, Role, ScriptRef } from "./domain";
import { pickProfile } from "./profiles";

/** The operator's launch cap. A plan (and so the origin chat that proposes it) cannot raise it. Handoff: limits.managedLaunches. */
export const MANAGED_LAUNCHES = 12;
export const ISOLATED_ACCESS = ["isolatedWorktree", "disposableTestCopy"];
// shortcut: a static table. pstack skills are installed for Claude Code on this host (~/.claude/plugins/cache/cursor-plugins/pstack);
// Codex has none. Probe the host when a third provider or a second machine is used.
export const PROVIDER_CAPS: Record<string, Capability[]> = { claude: ["pstack"], codex: [] };
/** Isolation: dry run fakes copies; live, a seat gets its own Paseo worktree only when the origin is a git checkout (`copies`). */
export const hostCaps = (dry: boolean, copies = false): Capability[] => (dry || copies ? ["isolation"] : []);

const role = (id: string, brief: string, requires: Capability[] = [], pstack?: string): Role => ({ id, v: 1, brief, requires, ...(pstack ? { pstack } : {}) });
export const ROLES: Record<string, Role> = {
  candidate: role("candidate", "You are one of several candidates working on the same task, each in its own copy. You cannot see the others. Work only in your own copy and never write the origin checkout. Produce the artifact and a short rationale naming the alternatives you rejected. Report each check you ran as a finding with its command (repro), expected and actual output.", ["isolation"]),
  judge: role("judge", "Score each candidate, by its label only, on each rubric criterion, and recommend a base. You are not told who or which model wrote a candidate; do not guess. Report one finding per candidate with its scores.", [], "Follow Phase C (Cross-judge) of the pstack arena skill."),
  verifier: role("verifier", "Verify the selected candidate independently, in your own clean copy: rerun its checks and report each as a finding with command, expected and actual output. Set verdict \"rejected\" on any finding that fails verification (or \"passed\" when it passes). Do not fix anything.", ["isolation"]),
  reviewer: role("reviewer", "Break this under your hypothesis. Prove each finding with a run in your own disposable copy: a failing test, a repro script or command output. Report each finding with the exact command (repro), the output it printed (actual) and the output the intent requires (expected). Leave out anything you did not run. No findings is a valid result. Do not fix anything.", ["isolation"], "Follow the adversary brief of the pstack interrogate skill."),
  reproducer: role("reproducer", "Rerun each reviewer finding's command on a clean copy. Set verdict confirmed when the output shows the failure, unconfirmed when you could not run it (an unavailable fixture means unverified), dismissed when the run does not show it. Merge findings that share a root cause. Do not fix anything: a fix needs a new task.", ["isolation"]),
};

export type TemplateInput = {
  goal: string;
  /** Seeds the blind order of arena candidates; the draft id, so the same draft always gives the same plan. */
  seed: string;
  /** Arena: one profile per candidate; Interrogate: one profile per reviewer; Decision: work seat profile(s). */
  seats?: string[];
  /** The host's profiles. Given, the default seats fall back to the first enabled profile with the needed access (or refuse). */
  profiles?: Profile[];
  judge?: string;
  verifier?: string;
  lead?: string;
  rubric?: string[];
  hypotheses?: string[];
  /** Decision gate template: human decision options (in `gate.select`). */
  options?: string[];
  /** Decision gate template: human validation walkthrough path linked in the gate task text. */
  walkthrough?: string;
  /** A new brief for a role: pinned as the next version ("judge@v2"). */
  overrides?: Partial<Record<keyof typeof ROLES, Partial<Pick<Role, "brief" | "requires" | "pstack">>>>;
};

/** A template cannot be built: no enabled profile has the access the seat needs. Shown in the plan preview, not a crash. */
export class TemplateRefusal extends Error {}
const ISO = ISOLATED_ACCESS;
/** A judge reads only the candidates' reports, given in its brief: any access but the web. */
export const JUDGE_ACCESS = ["reports", ...ISO];
/** Each template's default seats: the wanted profiles, and the access a fallback must have. The Profiles screen shows this table. */
export const TEMPLATE_DEFAULTS = {
  "arena@v1": { candidates: { wants: ["builder", "challenger"], access: ISO }, judge: { wants: ["challenger"], access: JUDGE_ACCESS }, verify: { wants: ["verifier"], access: ISO } },
  "interrogate@v1": { reviewers: { wants: ["challenger", "verifier"], access: ISO }, repro: { wants: ["verifier"], access: ISO } },
  "ship@v1": { accept: { wants: ["verifier"], access: ISO } },
  "decision@v1": { work: { wants: ["builder"], access: ISO }, accept: { wants: ["lead"], access: JUDGE_ACCESS } },
} satisfies Record<string, Record<string, { wants: string[]; access: readonly string[] }>>;
const A = TEMPLATE_DEFAULTS["arena@v1"], I = TEMPLATE_DEFAULTS["interrogate@v1"], D = TEMPLATE_DEFAULTS["decision@v1"];

/** Human validation checklist linked by the end-of-flow decision gate template. */
export const VALIDATION_WALKTHROUGH = "docs/native-walkthrough.md";
/** Default selectable outcomes for an end-of-flow decision gate (gateOptions adds Reject). */
export const DEFAULT_DECISION_OPTIONS = ["Accept and ship", "Request rework", "Defer"] as const;
/** Appended to acceptance/final seat task text in templates for different-goal follow-up handoffs. */
export const NEXT_FLOW_HANDOFF = "If follow-up work has a different goal, end your report with one fenced flow-plan JSON block drafting the next flow.";

/** Builds an end-of-flow decision and validation gate node (ordinary `gate` with `select` options; no new node kind). */
export function decisionGateNode(opts: { id?: string; needs: string[]; options?: string[]; walkthrough?: string; task?: string }): PlanNode {
  const walkthrough = opts.walkthrough ?? VALIDATION_WALKTHROUGH;
  return {
    id: opts.id ?? "decide",
    kind: "gate",
    select: opts.options?.length ? opts.options : [...DEFAULT_DECISION_OPTIONS],
    task: opts.task ?? `End-of-flow decision and human validation (${walkthrough}): review the acceptance report and open decisions, run the walkthrough, and pick how to close this flow.`,
    needs: opts.needs,
    required: true,
  };
}

/** A default seat's profile. Without `profiles` (tests, callers that name their seats) the wanted id is used as it is. */
function seatProfile(i: TemplateInput, want: string, access?: readonly string[], exclude: string[] = []): string {
  if (!i.profiles) return want;
  const r = pickProfile(i.profiles, want, access, exclude);
  if ("refusal" in r) throw new TemplateRefusal(r.refusal);
  return r.id;
}
/** Default seats for a list of wanted ids, each a different profile when the pool allows it. */
const defaultSeats = (i: TemplateInput, wants: string[], access?: readonly string[]) => wants.reduce<string[]>((acc, w) => [...acc, seatProfile(i, w, access, acc)], []);

function pinRoles(ids: string[], overrides: TemplateInput["overrides"] = {}) {
  const roles = ids.map((id) => { const o = overrides[id]; return o ? { ...ROLES[id], ...o, v: ROLES[id].v + 1 } : ROLES[id]; });
  return { roles, ref: (id: string) => { const r = roles.find((x) => x.id === id)!; return `${r.id}@v${r.v}`; } };
}

/** FNV-1a; deterministic, so the stored plan (not a replay) carries the blind order. */
const hash = (s: string) => { let h = 0x811c9dc5; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0; return h; };
const LABELS = "ABCDEF";
const base = { version: 1 as const, launchBudget: MANAGED_LAUNCHES, pingBudget: 2 };

export const DEFAULT_RUBRIC = ["Correct on the stated task", "Passes the same checks", "Smallest change that works", "Clear boundary a maintainer can extend"];

/** Arena v1: identical candidates in isolated copies, a judge that sees blind labels, a human selection gate, an independent verifier. */
function arenaV1(i: TemplateInput): Plan {
  const seats = i.seats ?? defaultSeats(i, A.candidates.wants, A.candidates.access);
  const order = seats.map((p, k) => ({ p, h: hash(`${i.seed}:${k}:${p}`) })).sort((a, b) => a.h - b.h).map((x) => x.p);
  const labels = order.map((_, k) => LABELS[k]);
  const { roles, ref } = pinRoles(["candidate", "judge", "verifier"], i.overrides);
  const rubric = i.rubric ?? DEFAULT_RUBRIC;
  const nodes: PlanNode[] = [
    ...order.map((p, k): PlanNode => ({ id: labels[k], kind: "seat", profile: p, role: ref("candidate"), task: i.goal, needs: [], required: false, group: "candidates" })),
    { id: "judge", kind: "seat", profile: i.judge ?? seatProfile(i, A.judge.wants[0], A.judge.access), role: ref("judge"), task: `Compare candidates ${labels.join(", ")} on this rubric: ${rubric.join("; ")}. Recommend a base.`, needs: labels, required: true },
    { id: "pick", kind: "gate", select: labels, task: "Pick the winning candidate, or no winner", needs: ["judge"], required: true },
    { id: "verify", kind: "seat", profile: i.verifier ?? seatProfile(i, A.verify.wants[0], A.verify.access), role: ref("verifier"), task: `Verify the selected candidate independently: rerun its checks in a clean copy. ${NEXT_FLOW_HANDOFF}`, needs: ["pick"], required: true },
  ];
  return { ...base, goal: i.goal, done: "A human picked a candidate and a separate seat verified it, or no winner", maxActive: Math.min(8, seats.length), template: "arena@v1", roles, nodes };
}

export const DEFAULT_HYPOTHESES = ["It gives a wrong result on an edge input", "It breaks an existing caller, a retry or a restart"];

/** Interrogate v1: reviewers with different failure hypotheses, each in a disposable copy, then one reproducer on a clean copy. No fix step. */
function interrogateV1(i: TemplateInput): Plan {
  const hyps = i.hypotheses ?? DEFAULT_HYPOTHESES;
  const seats = i.seats ?? defaultSeats(i, I.reviewers.wants, I.reviewers.access);
  const { roles, ref } = pinRoles(["reviewer", "reproducer"], i.overrides);
  const ids = hyps.map((_, k) => `R${k + 1}`);
  const nodes: PlanNode[] = [
    ...hyps.map((h, k): PlanNode => ({ id: ids[k], kind: "seat", profile: seats[k % seats.length], role: ref("reviewer"), task: `${i.goal}\nHypothesis: ${h}`, needs: [], required: false, group: "reviewers" })),
    { id: "repro", kind: "seat", profile: i.verifier ?? seatProfile(i, I.repro.wants[0], I.repro.access), role: ref("reproducer"), task: `Rerun every reviewer finding on a clean copy and mark it confirmed, unconfirmed or dismissed. ${NEXT_FLOW_HANDOFF}`, needs: ids, required: true },
  ];
  return { ...base, goal: i.goal, done: "Every finding is confirmed, unconfirmed or dismissed by a rerun. Fixes need a new task.", maxActive: Math.min(8, hyps.length), template: "interrogate@v1", roles, nodes };
}

/** The script an adapter runs to push, open a PR, merge and report. Gate auto-delete on this, not the template name. */
export const SHIP_SCRIPT = "open-pr";

/** Append a ship adapter to any plan. The adapter runs `open-pr` after `acceptId` finishes. */
export function withShip(plan: Plan, acceptId: string, base = "main"): Plan {
  const ship: PlanNode = { id: "ship", kind: "adapter", adapter: { script: SHIP_SCRIPT, args: [acceptId, base] } satisfies Omit<ScriptRef, "sha256">, task: "Push, open PR, merge when CI is green", needs: [acceptId], required: true };
  return { ...plan, nodes: [...plan.nodes, ship] };
}

/** Ship v1: one acceptance seat, then push → PR → CI → merge. No human gate on merge (D1 override). */
function shipV1(i: TemplateInput): Plan {
  const accept = i.seats?.[0] ?? seatProfile(i, "verifier", ISO);
  const nodes: PlanNode[] = [
    { id: "accept", kind: "seat", profile: accept, task: i.goal, required: true, needs: [] },
  ];
  const plan: Plan = { ...base, goal: i.goal, done: "The PR is merged and seat branches are deleted. Pull main in the plugin checkout, then reload.", maxActive: 1, template: "ship@v1", nodes };
  return withShip(plan, "accept");
}

/** Decision v1: work seat(s), an acceptance seat that drafts a next flow-plan if needed, and an end-of-flow decision & validation gate. */
function decisionV1(i: TemplateInput): Plan {
  const workProfiles = i.seats?.length ? i.seats : defaultSeats(i, D.work.wants, D.work.access);
  const workIds = workProfiles.length === 1 ? ["work"] : workProfiles.map((_, k) => `W${k + 1}`);
  const acceptProfile = i.lead ?? seatProfile(i, D.accept.wants[0], D.accept.access);
  const walkthrough = i.walkthrough ?? VALIDATION_WALKTHROUGH;
  const nodes: PlanNode[] = [
    ...workProfiles.map((p, k): PlanNode => ({ id: workIds[k], kind: "seat", profile: p, task: i.goal, needs: [], required: true })),
    {
      id: "accept",
      kind: "seat",
      profile: acceptProfile,
      task: `Compare the evidence from ${workIds.join(", ")} with done; list what is complete, what is missing, and each open decision with a recommendation. ${NEXT_FLOW_HANDOFF}`,
      needs: workIds,
      required: true,
    },
    decisionGateNode({ needs: ["accept"], options: i.options, walkthrough }),
  ];
  return {
    ...base,
    goal: i.goal,
    done: `Acceptance report reviewed, human validation (${walkthrough}) completed, and end-of-flow decision recorded`,
    maxActive: Math.min(8, Math.max(1, workProfiles.length)),
    template: "decision@v1",
    nodes,
  };
}

export const TEMPLATES: Record<string, (i: TemplateInput) => Plan> = { "arena@v1": arenaV1, "interrogate@v1": interrogateV1, "ship@v1": shipV1, "decision@v1": decisionV1 };
export const LATEST = { arena: "arena@v1", interrogate: "interrogate@v1", ship: "ship@v1", decision: "decision@v1" } as const;

// ---------- reading a plan or flow ----------
const latestProfile = (profiles: Profile[], id?: string) => profiles.filter((p) => p.id === id).sort((a, b) => b.v - a.v)[0];
export const roleOf = (plan: Plan, n: PlanNode) => (n.role ? plan.roles?.find((r) => `${r.id}@v${r.v}` === n.role) : undefined);
export const seatCaps = (p: Profile | undefined, host: Capability[]): Capability[] =>
  [...(PROVIDER_CAPS[p?.provider ?? ""] ?? []), ...(p && ISOLATED_ACCESS.includes(p.access) && host.includes("isolation") ? (["isolation"] as const) : [])];

/** A seat copy's branch, from its isolation key (`flow/attempt`). Deterministic, so the verifier can branch off the winner's. */
export const branchFor = (key: string) => `flows/${key.replace(/[^A-Za-z0-9/_-]/g, "-")}`;
/** Every branch this flow's isolated seats created, oldest first: what "Delete seat branches" lists and deletes. */
export const seatBranches = (f: Flow) => Object.values(f.attempts)
  .filter((a) => a.via === "launch" && ISOLATED_ACCESS.includes(f.profiles[a.profile]?.access ?? ""))
  .map((a) => branchFor(`${f.id}/${a.id}`));

/** True when a gate's `select` lists candidate steps in the plan (arena pick), false for a decision gate whose `select` lists choices. */
export const isCandidateGate = (nodes: Record<string, unknown> | Map<string, unknown>, g: Pick<PlanNode, "kind" | "select">) =>
  g.kind === "gate" && !!g.select?.length && g.select.some((id) => (nodes instanceof Map ? nodes.has(id) : id in nodes));

/** The candidate selection gate whose candidates include `id`, if any. */
export const selectionOf = (f: Flow, id: string) => Object.values(f.nodes).find((g) => isCandidateGate(f.nodes, g.spec) && g.spec.select?.includes(id));
/** A candidate stays blind (no profile, provider or model shown, no follow-up or fork) until its selection gate is done. */
export const blinded = (f: Flow, id: string) => { const g = selectionOf(f, id); return !!g && g.status !== "done"; };

// shortcut: a fixed word list; add a provider or model family here when Flows supports it.
const MODEL_WORDS = /\b(claude|codex|anthropic|openai|gpt-?[\w.-]*|haiku|sonnet|opus|fable|gemini)(?![a-z])/gi;
/** Text a blind reader may see: no commit trailer or author line, no provider or model name. */
export const hideModel = (s: string) =>
  s.split("\n").filter((l) => !/^\s*([\w-]+-by|author|committer|date):/i.test(l)).join("\n").replace(MODEL_WORDS, "[hidden]");

/**
 * Admission rules checked at launch, on top of the engine's checkPlan. Kept out of the reducer so flows stored before
 * step 5 replay unchanged. `errors` refuse the launch; `warnings` are shown in the preview.
 */
export function admitPlan(plan: Plan, profiles: Profile[], host: Capability[]): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const byId = new Map(plan.nodes.map((n) => [n.id, n]));
  const seats = plan.nodes.filter((n) => n.kind === "seat");
  for (const n of seats) {
    if (!n.done && !n.check) warnings.push(`Seat "${n.id}" has no done criterion or structured check.`);
    else if (!n.check) warnings.push(`Seat "${n.id}" has no structured check (deliverable and verify).`);
  }
  if (plan.launchBudget > MANAGED_LAUNCHES) errors.push(`The plan asks for ${plan.launchBudget} launches; the operator limit is ${MANAGED_LAUNCHES}.`);
  if (seats.length > Math.min(plan.launchBudget, MANAGED_LAUNCHES)) errors.push(`The plan needs ${seats.length} launches; the launch budget is ${Math.min(plan.launchBudget, MANAGED_LAUNCHES)}.`);
  if (plan.template && !TEMPLATES[plan.template]) errors.push(`Unknown template version ${plan.template}.`);
  // A plan cannot redefine a built-in role under its version, or drop a capability the built-in role requires.
  for (const r of plan.roles ?? []) {
    const b = ROLES[r.id];
    if (!b) continue;
    if (r.v === b.v && JSON.stringify({ ...r, pstack: r.pstack }) !== JSON.stringify({ ...b, pstack: b.pstack })) errors.push(`Role ${r.id}@v${r.v} differs from the built-in ${r.id}@v${b.v}; a changed role needs a new version.`);
    const dropped = b.requires.filter((c) => !r.requires.includes(c));
    if (dropped.length) errors.push(`Role ${r.id}@v${r.v} drops ${dropped.join(", ")}, which ${r.id} requires.`);
  }

  for (const n of seats) {
    const p = latestProfile(profiles, n.profile);
    if (!p) continue; // checkPlan names a missing profile
    const r = roleOf(plan, n);
    if (n.role && !r) { errors.push(`Seat "${n.id}" pins role ${n.role}, which the plan does not define.`); continue; }
    const caps = seatCaps(p, host);
    if (ISOLATED_ACCESS.includes(p.access) && !host.includes("isolation")) errors.push(`Seat "${n.id}" (${p.id}, ${p.access}) needs an isolated copy, which needs an origin with a git checkout.`);
    for (const c of r?.requires ?? []) {
      if (caps.includes(c)) continue;
      if (c === "isolation" && !ISOLATED_ACCESS.includes(p.access)) errors.push(`Seat "${n.id}" (role ${n.role}) must use a profile with an isolated copy; ${p.id} has ${p.access}.`);
      else if (c !== "isolation") errors.push(`Seat "${n.id}" (role ${n.role}) needs ${c}, which ${p.provider} lacks.`);
    }
    if (r?.pstack && !caps.includes("pstack")) warnings.push(`Seat "${n.id}" runs on ${p.provider}, which has no pstack skills: its ${n.role} brief is adapted (the pstack instruction is left out).`);
  }

  // A selection gate: same brief, same inputs, same role, and no candidate can read another's work before judging.
  const upstream = (id: string, seen = new Set<string>()): Set<string> => {
    const n = byId.get(id);
    for (const d of [...(n?.needs ?? []), ...(n?.forkOf ? [n.forkOf] : [])]) if (!seen.has(d)) { seen.add(d); upstream(d, seen); }
    return seen;
  };
  for (const g of plan.nodes.filter((n) => n.select)) {
    if (g.kind !== "gate") { errors.push(`"${g.id}" selects options but is not a gate.`); continue; }
    if (!isCandidateGate(byId, g)) {
      const trimmed = g.select!.map((s) => s.trim());
      if (trimmed.some((s) => !s)) errors.push(`Gate "${g.id}" has an empty decision option.`);
      if (new Set(trimmed).size !== trimmed.length) errors.push(`Gate "${g.id}" has duplicate decision options.`);
      continue;
    }
    const cands = g.select!.map((id) => byId.get(id));
    if (cands.some((c) => !c || c.kind !== "seat")) { errors.push(`Gate "${g.id}" selects a step that is not a seat in the plan.`); continue; }
    const [first] = cands as PlanNode[];
    for (const c of cands as PlanNode[]) {
      if (c.task !== first.task || c.role !== first.role || c.needs.join() !== first.needs.join()) errors.push(`Candidate "${c.id}" must have the same task, inputs and role as "${first.id}".`);
      const sees = [...upstream(c.id)].filter((u) => g.select!.includes(u));
      if (sees.length) errors.push(`Candidate "${c.id}" can see candidate ${sees.join(", ")} before judging.`);
    }
  }
  return { errors, warnings };
}

export { buildReworkPair, hasRejectFinding, isRejectedGate, isRejectedVerifier, MAX_REWORK_ROUNDS, reworkRounds, reworkStatus, reworkTarget, type ReworkStatus } from "./rework";
