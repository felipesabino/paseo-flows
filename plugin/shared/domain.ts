// Flows domain. Boundary payloads are Zod (versioned); engine state is plain data.
import { z } from "zod";

// ---------- boundary: a plan the origin agent submits or the user edits ----------
/** A file name inside `.paseo/flows/scripts/`: no path separators, no leading dot, no "..". */
export const SCRIPT_NAME = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const SCRIPTS_DIR = ".paseo/flows/scripts";
/** An adapter step runs a script committed in the origin workspace. `sha256` is pinned at launch. */
export const ScriptRefSchema = z.object({
  script: z.string().regex(SCRIPT_NAME, `a file name in ${SCRIPTS_DIR}, without "/" or ".."`),
  args: z.array(z.string().max(200)).max(20).default([]),
  sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
});
export type ScriptRef = z.output<typeof ScriptRefSchema>;
export const PlanNodeSchema = z.object({
  id: z.string().regex(/^[A-Za-z][\w-]{0,40}$/),
  kind: z.enum(["seat", "adapter", "gate", "join"]),
  task: z.string().min(1),
  /** What finishes this step alone; `plan.done` is the whole flow's criterion. */
  done: z.string().min(1).max(500).optional(),
  /** Structured check: a named deliverable and a verification command or criterion. Supplements `done` (kept for display). */
  check: z.object({
    deliverable: z.string().min(1).max(300),
    verify: z.string().min(1).max(500),
  }).optional(),
  needs: z.array(z.string()).default([]),
  /** History only: a fork records where it came from and never blocks scheduling. */
  forkOf: z.string().optional(),
  profile: z.string().optional(),
  /** A string is a pre-step-4 adapter name, kept so old flows replay; new flows need a script. */
  adapter: z.union([z.string(), ScriptRefSchema]).optional(),
  required: z.boolean().default(true),
  group: z.string().optional(),
  /** A pinned role, "id@vN", from `plan.roles`: its brief and the capabilities it needs (shared/templates.ts). */
  role: z.string().regex(/^[a-z][\w-]{0,30}@v\d+$/).optional(),
  /** Gate only: a selection gate. The human picks one of these candidate steps, or none. */
  select: z.array(z.string()).min(1).max(6).optional(),
  /** Rework metadata set when this seat belongs to a fix-and-recheck pair. */
  rework: z.object({
    target: z.string().min(1).max(41),
    round: z.number().int().min(1),
    role: z.enum(["fix", "recheck"]),
  }).optional(),
});
export const CAPABILITIES = ["isolation", "pstack"] as const;
export type Capability = (typeof CAPABILITIES)[number];
/** A role's brief, versioned like a profile. `requires` refuses a seat without the capability; `pstack` is an extra
 *  instruction only providers with pstack skills get (others get the plain brief and a plan-check warning). */
export const RoleSchema = z.object({
  id: z.string().regex(/^[a-z][\w-]{0,30}$/),
  v: z.number().int().min(1),
  brief: z.string().min(1).max(2000),
  requires: z.array(z.enum(CAPABILITIES)).default([]),
  pstack: z.string().max(1000).optional(),
});
export type Role = z.output<typeof RoleSchema>;
export const PlanSchema = z.object({
  version: z.literal(1),
  goal: z.string().min(1),
  done: z.string().min(1),
  maxActive: z.number().int().min(1).max(8),
  launchBudget: z.number().int().min(1).max(100).default(12),
  pingBudget: z.number().int().min(0).max(50).default(2),
  nodes: z.array(PlanNodeSchema).min(1),
  /** The template that generated the plan, "arena@v1"; absent for hand-made plans. */
  template: z.string().regex(/^[a-z]+@v\d+$/).optional(),
  /** Role versions the nodes pin. Optional so plans stored before step 5 replay unchanged. */
  roles: z.array(RoleSchema).optional(),
});
export type PlanInput = z.input<typeof PlanSchema>;
export type Plan = z.output<typeof PlanSchema>;
export type PlanNode = z.output<typeof PlanNodeSchema>;

/** What a seat may touch. Each option's effect is explained on the Profiles screen (`ACCESS_EFFECT`). */
export const ACCESS = ["reports", "webAndOwnReports", "isolatedWorktree", "disposableTestCopy"] as const;
export const ACCESS_EFFECT: Record<(typeof ACCESS)[number], string> = {
  reports: "Reads the origin workspace and sends its report with the flow_report tool. No web access.",
  webAndOwnReports: "Also allows web search and page fetch, in addition to the report tool.",
  isolatedWorktree: "Works in its own Git worktree and branch. Never writes the origin checkout. Needs a git checkout.",
  disposableTestCopy: "Runs in a disposable copy for tests and reruns. Never writes the origin checkout. Needs a git checkout.",
};
/** A profile's role label. A label only: the prompt comes from the plan's pinned role (fixed in code). */
export const PROFILE_ROLES = ["research", "implementation", "review", "verification", "synthesis"] as const;
export const PROFILE_ROLE_EFFECT: Record<(typeof PROFILE_ROLES)[number], string> = {
  research: "Label for finding and checking sources.",
  implementation: "Label for changing code in its own copy.",
  review: "Label for finding problems in a change.",
  verification: "Label for rerunning checks in a clean copy.",
  synthesis: "Label for combining findings into one answer.",
};
const PROFILE_ID = /^[a-z][a-z0-9-]{0,30}$/;
export const PROFILE_NAME_MAX = 60;
export const PROFILE_INSTRUCTIONS_MAX = 2000;

/**
 * A profile version. `id` never changes. `name`, `enabled` and `instructions` may be absent in rows and events written
 * before they existed: absent `name` shows the id, absent `enabled` means enabled. Never test `enabled` for truth.
 */
export const ProfileSchema = z.object({
  id: z.string().regex(PROFILE_ID, "Use lowercase letters, digits and dashes, starting with a letter."),
  v: z.number().int().min(1),
  name: z.string().trim().min(1, "Give the profile a name.").max(PROFILE_NAME_MAX, `The name is at most ${PROFILE_NAME_MAX} characters.`).optional(),
  enabled: z.boolean().optional(),
  provider: z.string(),
  model: z.string().optional(),
  role: z.enum(PROFILE_ROLES, { error: `Choose a role: ${PROFILE_ROLES.join(", ")}.` }),
  access: z.enum(ACCESS, { error: `Choose an access level: ${ACCESS.join(", ")}.` }),
  instructions: z.string().max(PROFILE_INSTRUCTIONS_MAX, `Instructions are at most ${PROFILE_INSTRUCTIONS_MAX} characters.`).optional(),
});
/** What the Profiles screen sends to add or update a profile. The server adds the version. Provider and model are checked against the host. */
export const ProfileDraftSchema = ProfileSchema.omit({ v: true, enabled: true });
export type ProfileDraft = z.output<typeof ProfileDraftSchema>;
export const profileName = (p: { id: string; name?: string }) => p.name ?? p.id;
export const isEnabled = (p: { enabled?: boolean }) => p.enabled !== false;
export type Profile = z.output<typeof ProfileSchema>;

// ---------- engine state ----------
export type TaskStatus =
  | "blocked" // predecessors not done
  | "ready" // may start, waiting for a slot or budget
  | "launching" // slot reserved, launch command in the outbox
  | "running" // a model turn is active
  | "needs_input" // a targeted action is open; slot released
  | "waiting" // external wait; no slot
  | "unknown" // external state cannot be read; never success
  | "done"
  | "failed"
  | "cancelled";

export const HOLDS_SLOT: readonly TaskStatus[] = ["launching", "running"];
/** A seat waiting on a tool permission is mid-turn: its session stays live, so it keeps its model slot. */
export const holdsSlot = (f: Flow, n: Node) => HOLDS_SLOT.includes(n.status) || openPermissions(f, n.spec.id).length > 0;
export const openPermissions = (f: Flow, nodeId: string) => Object.values(f.actions).filter((a) => a.nodeId === nodeId && a.permission && a.status === "open");

/** Usage the host reported for one turn. Missing fields were not reported. */
export type TurnUsage = { inputTokens?: number; cachedInputTokens?: number; outputTokens?: number; costUsd?: number };
/** Sum over turns. `pricedTurns` counts the turns whose provider reported a cost. */
export type Usage = { inputTokens: number; cachedInputTokens: number; outputTokens: number; costUsd: number; turns: number; pricedTurns: number };
export const TERMINAL: readonly TaskStatus[] = ["done", "failed", "cancelled"];

/** `cwd` is the origin workspace's directory, resolved by the server; scripts run there. */
export type Origin = { hostId: string; workspaceId: string; agentId: string; cwd?: string };

export type Attempt = {
  id: string; // `${nodeId}#${n}`
  nodeId: string;
  n: number;
  profile: string; // "buyer@v2", pinned at launch
  /** A follow-up is another attempt on the same session: via "send", same agentId. */
  via: "launch" | "send";
  opKey: string;
  text?: string; // what a send attempt delivered
  agentId?: string;
  turnId?: string;
  checkpoint?: string;
  result?: { kind: "done" | "failed" | "canceled"; detail?: string };
  /** How the turn reported: the flow_report tool, or the fenced block fallback. */
  reportVia?: "tool" | "block";
  usage?: Usage;
  /** The seat's permission mode at launch and why (shared/modes.ts). Absent in logs written before it existed. */
  mode?: string;
};

export type Artifact = { uri: string; digest: string; rev: number };

export const FindingSchema = z.object({
  id: z.string().min(1).max(40),
  claim: z.string().min(1).max(1000),
  sources: z.array(z.string().max(300)).max(20).default([]),
  limits: z.string().max(1000).optional(),
  /** Code findings: the command that shows it, what the intent requires and what the run printed. */
  repro: z.string().max(1000).optional(),
  expected: z.string().max(1000).optional(),
  actual: z.string().max(1000).optional(),
  /** Set by a reproducer seat ("confirmed" | "unconfirmed" | "dismissed") or a verifier seat ("passed" | "rejected"). */
  verdict: z.enum(["confirmed", "unconfirmed", "dismissed", "passed", "rejected"]).optional(),
});
export type Finding = z.output<typeof FindingSchema>;

export type Node = {
  spec: PlanNode;
  status: TaskStatus;
  attempts: string[];
  outputRev: number; // 0 = nothing delivered yet
  artifact?: Artifact;
  /** Findings of the current output revision. */
  findings?: Finding[];
  summary?: string;
  /** Message to send when the node gets a slot again (answer to a question, follow-up). */
  pendingSend?: { text: string; opKey: string };
  /** Gate only: upstream artifacts at approval. A change reopens the gate. */
  approval?: Record<string, { rev: number; digest: string }>;
  reason?: string;
  usage?: Usage;
  waitRounds?: number;
  /** Selection gate only: the candidate step the human picked. */
  selected?: string;
};

export type Wait = {
  id: string;
  nodeId: string;
  condition: string;
  jobHandle?: string;
  every: number; // minutes
  backoff: number; // minutes, grows on transport failure
  nextCheckAt: number; // minutes since epoch (engine clock)
  lastOkAt?: number;
  /** A changed value is progress: a job's percentage, or a script's last output line. */
  lastProgress?: { value: number | string; at: number };
  remote: "unknown" | "running" | "succeeded" | "failed";
  lease?: Lease;
  /** Remote facts from the last good check (remote-job-style status, docs/remote-job-contract.md). */
  submission?: SubmissionFact;
  revision?: string;
  dataCheck?: DataCheck;
  /** When the wait started and when the last check answered (good or not), for the telemetry line. */
  since?: number;
  lastCheckAt?: number;
  /** How many times this step's wait started; a restart (recheck, gate reopened) gets fresh check opKeys. */
  round?: number;
  /** opKey of the check command in flight; prevents a second check before the first answers. */
  inflight?: string;
  checks: number;
  /** Script waits: the script name and what its last run printed and returned. */
  script?: string;
  lastExit?: number;
  lastOutput?: string;
};

/** `mine`: held by this flow's submitted job. `expiresAt` (engine minutes): a lease not renewed by then is lost. */
export type Lease = { holder: string | null; mine: boolean; expiresAt?: number };
/** Correlation of a submission key with a remote job. "unknown": the remote cannot say; never treated as success. */
export type SubmissionFact = { key: string; state: "missing" | "found" | "unknown"; jobId?: string };
export type DataCheck = { ok: boolean; detail: string };

/** A fact that stops every further release action until a later check proves it cleared. */
export type BlockerKind = "stale_permission" | "lease_lost" | "unknown_submission" | "data_check_failed";
export type Blocker = { id: string; kind: BlockerKind; nodeId: string; reason: string; at: number; clearedAt?: number; cleared?: string; expect?: string[] };
export const openBlockers = (f: Flow) => Object.values(f.blockers ?? {}).filter((b) => b.clearedAt == null);

export type Action = {
  id: string;
  attemptId: string;
  nodeId: string;
  question: string;
  options: string[];
  multi: boolean;
  version: number;
  status: "open" | "answered" | "superseded";
  /** Set when the action is a tool permission the seat's session is waiting on. */
  permission?: { requestId: string; agentId: string; tool: string; opKey?: string };
  /** Set when the action asks what to do about a blocker. It closes when a check clears it or you stop the release. */
  blocker?: string;
  /** How a closed action ended, for the inspector. */
  resolution?: string;
};

export type MergeDecision = "accept" | "defer" | "reject" | "challenge";
export type Merge = {
  id: string;
  basis: Record<string, number>; // nodeId -> outputRev previewed
  decisions: Record<string, MergeDecision>;
  status: "preview" | "stale" | "sending" | "delivered" | "uncertain" | "failed";
  opKey?: string;
  tries: number;
  receipt?: string;
};

export type Flow = {
  id: string;
  origin: Origin;
  plan: Plan;
  planRev: number;
  contextHash: string;
  state: "running" | "paused" | "cancelled" | "done";
  nodes: Record<string, Node>;
  order: string[]; // topological
  attempts: Record<string, Attempt>;
  waits: Record<string, Wait>;
  actions: Record<string, Action>;
  blockers: Record<string, Blocker>;
  merges: Record<string, Merge>;
  delivered: Record<string, number>; // nodeId -> last delivered outputRev
  budget: { launches: number; launchesUsed: number; pings: number; pingsUsed: number };
  profiles: Record<string, Profile>; // pinned "id@v" -> profile
  usage: Usage;
  /** "Delete seat branches" on a finished flow (issue 31): the exact branches confirmed, and how the last request ended. */
  /** Launch attempts whose seat copies were archived (after the merge, a cancel or a branch deletion): no follow-up reaches them. */
  archived?: string[];
  branches?: { status: "deleting" | "deleted" | "refused"; list: string[]; n: number; opKey: string; deleted?: string[]; detail?: string };
};

export type EngineState = { now: number; flows: Record<string, Flow> };

// ---------- events (facts, deduplicated by key) ----------
// Key conventions: adapter results `${opKey}:result`; turn ends `turn:${agentId}:${turnId}` (one key per turn,
// so a turn is classified once as asked or completed); user actions carry a client-generated key.
type E<T extends string, B> = { type: T; key: string; flowId: string; at: number } & B;
export type EngineEvent =
  | E<"flow.created", { origin: Origin; plan: Plan; contextHash: string; profiles: Profile[] }>
  | E<"flow.paused", {}>
  | E<"flow.resumed", {}>
  | E<"flow.cancelled", {}>
  | E<"attempt.launched", { attemptId: string; agentId: string; mode?: string }>
  | E<"attempt.launch_failed", { attemptId: string; error: string }>
  | E<"op.uncertain", { opKey: string; note: string }>
  | E<"op.failed", { opKey: string; error: string }>
  | E<"op.reconciled", { opKey: string; happened: boolean; agentId?: string; receipt?: string }>
  | E<"node.forked", { node: z.input<typeof PlanNodeSchema> }>
  /** A new seat in a new plan revision, after the plan was launched (feedback after the join). */
  | E<"node.added", { node: z.input<typeof PlanNodeSchema> }>
  | E<"turn.completed", { agentId: string; turnId: string; outcome: "completed" | "failed" | "canceled"; artifact?: Artifact; predicateMet?: boolean; error?: string; findings?: Finding[]; summary?: string; usage?: TurnUsage; via?: "tool" | "block"; repo?: { committed: boolean; clean: boolean; detail?: string } }>
  | E<"turn.asked", { agentId: string; turnId: string; question: string; options: string[]; multi: boolean; usage?: TurnUsage; via?: "tool" | "block" }>
  | E<"action.answered", { actionId: string; version: number; choice?: string; text: string }>
  | E<"wait.started", { nodeId: string; condition: string; jobHandle?: string; every?: number }>
  | E<"wait.checked", { waitId: string; ok: boolean; remote?: "running" | "succeeded" | "failed"; progress?: number; lease?: Lease; exit?: number; output?: string; reason?: string; submission?: SubmissionFact; revision?: string; dataCheck?: DataCheck }>
  | E<"wait.check_now", { waitId: string }>
  | E<"clock.tick", {}>
  | E<"merge.previewed", { mergeId: string; decisions: Record<string, MergeDecision> }>
  | E<"merge.confirmed", { mergeId: string }>
  | E<"merge.receipt", { opKey: string; receipt: string }>
  | E<"node.followup", { nodeId: string; text: string }>
  | E<"node.retry", { nodeId: string; reason?: string }>
  | E<"node.rework", { nodeId: string; note?: string }>
  | E<"branches.delete_requested", {}>
  | E<"branches.deleted", { opKey: string; deleted: string[] }>
  // Permission keys: `perm:${agentId}:${requestId}` and `perm:${agentId}:${requestId}:resolved`, whoever saw it first.
  | E<"permission.requested", { agentId: string; requestId: string; tool: string; summary: string }>
  | E<"permission.answered", { actionId: string; version: number; behavior: "allow" | "deny"; message?: string }>
  | E<"permission.resolved", { agentId: string; requestId: string; behavior: "allow" | "deny" | "unknown"; by: "flows" | "elsewhere" }>;
export type EventType = EngineEvent["type"];

// ---------- commands (outbox, unique by opKey; the adapter executes them) ----------
export type Command =
  /** `isolation`: the seat must run in its own copy named `key`, never the origin checkout (profile access isolatedWorktree or
   *  disposableTestCopy). `from`: the copy starts from that seat's copy (the verifier from the picked candidate). */
  | { kind: "launch"; opKey: string; flowId: string; attemptId: string; profile: Profile; brief: string; metadata: Record<string, string>; isolation?: { access: string; key: string; from?: string };
      /** Blind candidates this seat judges: the adapter appends each copy's squashed diff (no messages, authors or trailers). */
      blindDiffs?: { label: string; key: string }[] }
  /** Archive the flow's seat copies. Idempotent; re-run after a crash. */
  | { kind: "cleanup"; opKey: string; flowId: string }
  /** Delete these seat branches (all under flows/<flowId>/) in the origin repo; refused while a copy is still checked out. Idempotent. */
  | { kind: "delete_branches"; opKey: string; flowId: string; branches: string[] }
  | { kind: "send"; opKey: string; flowId: string; attemptId: string; agentId: string; text: string }
  | { kind: "check"; opKey: string; flowId: string; waitId: string; jobHandle?: string; script?: ScriptRef; cwd?: string }
  | { kind: "deliver"; opKey: string; flowId: string; mergeId: string; agentId: string; text: string }
  | { kind: "reconcile"; opKey: string; flowId: string; target: string; note: string }
  | { kind: "permit"; opKey: string; flowId: string; agentId: string; requestId: string; behavior: "allow" | "deny"; message?: string };
