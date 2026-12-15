// Test fixtures: plans from the approved prototypes, a fake adapter and a fake clock.
import type { Command, EngineEvent, PlanInput, Profile } from "../../shared/domain";
import { PlanSchema } from "../../shared/domain";
import type { Adapter, CheckResult, Inspection } from "./runner";
import { DefiniteFailure } from "./runner";
import { scriptResult } from "../scripts";
import { STATUS_SCRIPT, type RemoteJobSim } from "../remote-job-sim";

export const PROFILES: Profile[] = [
  { id: "buyer", v: 1, provider: "codex", model: "gpt-6-luna", role: "research", access: "webAndOwnReports" },
  { id: "analyst", v: 1, provider: "claude", model: "claude-haiku-5-5", role: "research", access: "webAndOwnReports" },
  { id: "builder", v: 1, provider: "claude", role: "implementation", access: "isolatedWorktree" },
  { id: "challenger", v: 1, provider: "codex", role: "review", access: "disposableTestCopy" },
  { id: "lead", v: 1, provider: "claude", role: "synthesis", access: "reports" },
  { id: "verifier", v: 1, provider: "claude", role: "verification", access: "disposableTestCopy" },
];

export const RESEARCH: PlanInput = {
  version: 1, goal: "Find buyers of French data", done: "A sourced report with findings and limits", maxActive: 2,
  nodes: [
    { id: "B1", kind: "seat", profile: "buyer", task: "International buyers of French data" },
    { id: "B2", kind: "seat", profile: "analyst", task: "Solo data businesses" },
    { id: "B3", kind: "seat", profile: "buyer", task: "Actual requests and purchasing budgets" },
    { id: "join", kind: "join", task: "All branches report", needs: ["B1", "B2", "B3"] },
    { id: "synth", kind: "seat", profile: "lead", task: "Synthesize the findings", needs: ["join"] },
  ],
};

export const PIPELINE: PlanInput = {
  version: 1, goal: "Release ingest v2.4", done: "Validated run reported", maxActive: 2,
  nodes: [
    { id: "build", kind: "seat", profile: "builder", task: "Build ingest v2.4" },
    { id: "watch", kind: "adapter", adapter: "currentJob", task: "Current job finishes and frees the lease" },
    { id: "review", kind: "seat", profile: "challenger", task: "Review the build", needs: ["build"] },
    { id: "release", kind: "gate", task: "Authorize eu-west deploy of sha256:5c1e", needs: ["review", "watch"] },
    { id: "deploy", kind: "adapter", adapter: "lockedDeploy", task: "eu-west lease is free", needs: ["release"] },
  ],
};

/** Prototype C: a four-hour run under the eu-west lease, watched through the read-only `job-status` script. */
const statusWait = (...args: string[]) => ({ script: STATUS_SCRIPT, args, sha256: "c".repeat(64) });
export const PIPELINE_C: PlanInput = {
  version: 1, goal: "Release ingest v2.4", done: "Validated run reported", maxActive: 2,
  nodes: [
    { id: "build", kind: "seat", profile: "builder", task: "Build ingest v2.4" },
    { id: "watch", kind: "adapter", adapter: statusWait("lease=eu-west"), task: "The current holder frees the eu-west lease" },
    { id: "review", kind: "seat", profile: "challenger", task: "Review the build", needs: ["build"] },
    { id: "release", kind: "gate", task: "Authorize the eu-west run of this build", needs: ["review", "watch"] },
    { id: "run", kind: "adapter", adapter: statusWait("submission=ingest-v2.4", "lease=eu-west", "env=eu-west"), task: "The submitted run finishes under our lease", needs: ["release"] },
    { id: "validate", kind: "adapter", adapter: statusWait("submission=ingest-v2.4", "validate"), task: "The run's outputs pass the data check", needs: ["run"] },
    { id: "publish", kind: "gate", task: "Publish the validated outputs", needs: ["validate"] },
    { id: "report", kind: "seat", profile: "lead", task: "Write the release report", needs: ["publish"] },
  ],
};

export const plan = (p: PlanInput) => PlanSchema.parse(p);
export const ORIGIN = { hostId: "h1", workspaceId: "w1", agentId: "origin-agent" };

export function created(flowId: string, p: PlanInput, at = 0, profiles = PROFILES): EngineEvent {
  return { type: "flow.created", key: `${flowId}:created`, flowId, at, origin: ORIGIN, plan: plan(p), contextHash: "ctx1", profiles };
}

export class Clock {
  t = 0;
  now = () => this.t;
  advance(min: number) { this.t += min; }
}

type Fault = "definite" | "ambiguous-applied" | "ambiguous-lost";

/** Remote side of the fake world: survives "crashes" of the runner and store. */
export class FakeRemote implements Adapter {
  agents = new Map<string, string>(); // opKey -> agentId
  launches = 0;
  /** Launch commands that created an agent, in order. */
  launched: Command[] = [];
  sends: { opKey: string; agentId: string; text: string }[] = [];
  deliveries = new Map<string, string>(); // opKey -> receipt
  checks: Command[] = [];
  script: CheckResult[] = []; // next check results; default running
  faults = new Map<string, Fault>(); // command kind -> fault for the next call
  always = new Map<string, Fault>(); // command kind -> fault on every call
  inspectInconclusive = false;
  /** Every call that reached the remote, idempotent or not. "Exactly once" tests assert these, not the deduplicated maps. */
  raw = { launch: 0, send: 0, deliver: 0, permit: 0 };
  /** Flows whose seat copies were archived, one entry per cleanup call. */
  cleanups: string[] = [];
  /** Tool permissions the agents wait on, as `${agentId}:${requestId}`; answering removes one. */
  pending = new Set<string>();
  permits: { requestId: string; behavior: string; message?: string }[] = [];
  /** When set, `job-status` checks read this simulator (after any queued `script` result). */
  jobs?: RemoteJobSim;

  private fault(kind: string) {
    const f = this.faults.get(kind) ?? this.always.get(kind);
    this.faults.delete(kind);
    return f;
  }

  async launch(cmd: Extract<Command, { kind: "launch" }>) {
    this.raw.launch += 1;
    await Promise.resolve(); // a real call yields; lets concurrent drains interleave
    const f = this.fault("launch");
    if (f === "definite") throw new DefiniteFailure("profile not allowed");
    if (f === "ambiguous-lost") throw new Error("socket closed");
    const existing = this.agents.get(cmd.opKey); // idempotency key: never two agents for one opKey
    const agentId = existing ?? `agent-${this.agents.size + 1}`;
    if (!existing) { this.agents.set(cmd.opKey, agentId); this.launches += 1; this.launched.push(cmd); }
    if (f === "ambiguous-applied") throw new Error("socket closed after create");
    return { agentId };
  }

  async send(cmd: Extract<Command, { kind: "send" }>) {
    this.raw.send += 1;
    if (this.fault("send") === "definite") throw new DefiniteFailure("agent archived");
    if (!this.sends.some((s) => s.opKey === cmd.opKey)) this.sends.push({ opKey: cmd.opKey, agentId: cmd.agentId, text: cmd.text });
  }

  async check(cmd: Extract<Command, { kind: "check" }>) {
    this.checks.push(cmd);
    const f = this.fault("check");
    if (f) throw new Error("telemetry unreachable");
    const next = this.script.shift();
    if (next) return next;
    if (this.jobs && cmd.script?.script === STATUS_SCRIPT) { const r = this.jobs.run(cmd.script.args); return scriptResult(STATUS_SCRIPT, r.code, r.line); }
    return { ok: true, remote: "running" as const };
  }

  async deliver(cmd: Extract<Command, { kind: "deliver" }>) {
    this.raw.deliver += 1;
    const f = this.fault("deliver");
    if (f === "ambiguous-lost") throw new Error("socket closed");
    const r = this.deliveries.get(cmd.opKey) ?? `msg-${this.deliveries.size + 1}`;
    this.deliveries.set(cmd.opKey, r);
    if (f === "ambiguous-applied") throw new Error("socket closed after send");
    return { receipt: r };
  }

  async permit(cmd: Extract<Command, { kind: "permit" }>) {
    this.raw.permit += 1;
    const f = this.fault("permit");
    if (f === "definite") throw new DefiniteFailure("agent archived");
    if (f === "ambiguous-lost") throw new Error("socket closed");
    if (!this.pending.delete(`${cmd.agentId}:${cmd.requestId}`)) return { already: true };
    this.permits.push({ requestId: cmd.requestId, behavior: cmd.behavior, message: cmd.message });
    if (f === "ambiguous-applied") throw new Error("socket closed after respond");
    return { already: false };
  }

  async cleanup(cmd: Extract<Command, { kind: "cleanup" }>) { this.cleanups.push(cmd.flowId); }

  /** Seat branches that exist in the fake repo; a test adds them and may mark one checked out. */
  branches = new Set<string>();
  checkedOut = new Set<string>();
  async deleteBranches(cmd: Extract<Command, { kind: "delete_branches" }>) {
    const busy = cmd.branches.filter((b) => this.checkedOut.has(b));
    if (busy.length) throw new DefiniteFailure(`Seat copies still open on ${busy.join(", ")}.`);
    const deleted = cmd.branches.filter((b) => this.branches.delete(b));
    return { deleted };
  }

  async inspect(cmd: Command): Promise<Inspection> {
    if (this.inspectInconclusive) return { inconclusive: "remote did not answer" };
    if (cmd.kind === "permit") return this.pending.has(`${cmd.agentId}:${cmd.requestId}`) ? { found: false } : { found: true };
    if (cmd.kind === "launch") return this.agents.has(cmd.opKey) ? { found: true, agentId: this.agents.get(cmd.opKey) } : { found: false };
    if (cmd.kind === "deliver") return this.deliveries.has(cmd.opKey) ? { found: true, receipt: this.deliveries.get(cmd.opKey) } : { found: false };
    if (cmd.kind === "send") return this.sends.some((s) => s.opKey === cmd.opKey) ? { found: true } : { found: false };
    return { found: false };
  }
}
