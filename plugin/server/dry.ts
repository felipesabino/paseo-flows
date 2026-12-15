// Dry run: an adapter that answers like Paseo and touches nothing, the demo plans, and the simulated remote side.
import { createHash } from "node:crypto";
import type { Command, Flow, Plan } from "../shared/domain";
import { SCRIPTS_DIR } from "../shared/domain";
import { DRY_CHECKS, DRY_OPS } from "../shared/rpc";
import { type Adapter, type CheckResult, DefiniteFailure } from "./engine/runner";
import { NOT_YET, scriptResult, type ScriptInfo } from "./scripts";
import { STATUS_SCRIPT, target, RemoteJobSim } from "./remote-job-sim";

export type DryCheck = (typeof DRY_CHECKS)[number];
export type DryOp = (typeof DRY_OPS)[number];
const RESULTS: Record<DryCheck, CheckResult> = {
  not_yet: { ok: true, remote: "running", exit: NOT_YET, output: "Dry run: script not run (simulated not yet)" },
  done: { ok: true, remote: "succeeded", exit: 0, output: "Dry run: simulated done" },
  failed: { ok: true, remote: "failed", exit: 1, output: "Dry run: simulated failure", reason: "Dry run: simulated failure" },
};

/** In dry run a script is never read or run; the preview shows this stand-in. */
export const dryScript = (name: string): ScriptInfo => {
  const content = `#!/bin/sh\n# Dry run: Flows never reads or runs ${name}.\nexit ${NOT_YET}\n`;
  return { ok: true, name, path: `${SCRIPTS_DIR}/${name}`, content, sha256: createHash("sha256").update(content).digest("hex") };
};

const seat = (id: string, profile: string, task: string, needs: string[] = []) => ({ id, kind: "seat" as const, profile, task, needs, required: true });
const statusWait = (id: string, task: string, needs: string[], ...args: string[]) => ({ id, kind: "adapter" as const, adapter: { script: STATUS_SCRIPT, args }, task, needs, required: true });
const gate = (id: string, task: string, needs: string[]) => ({ id, kind: "gate" as const, task, needs, required: true });
const base = { version: 1 as const, maxActive: 2, launchBudget: 12, pingBudget: 2 };
export const DEMO_PLANS: Record<"research" | "pipeline", (goal: string) => Plan> = {
  research: (goal) => ({ ...base, goal, done: "A sourced report with findings and limits", nodes: [
    seat("B1", "buyer", "International buyers of French data"), seat("B2", "analyst", "Solo data businesses"), seat("B3", "buyer", "Actual requests and purchasing budgets"),
    { id: "join", kind: "join", task: "All branches report", needs: ["B1", "B2", "B3"], required: true },
  ] }),
  // Prototype C: plugin/server/engine/fixtures.ts PIPELINE_C, on the simulator.
  pipeline: (goal) => ({ ...base, goal, done: "Validated run reported", nodes: [
    seat("build", "builder", "Build ingest v2.4"),
    statusWait("watch", "The current holder frees the eu-west lease", [], "lease=eu-west"),
    seat("review", "challenger", "Review the build", ["build"]),
    gate("release", "Authorize the eu-west run of this build", ["review", "watch"]),
    statusWait("run", "The submitted run finishes under our lease", ["release"], "submission=ingest-v2.4", "lease=eu-west", "env=eu-west"),
    statusWait("validate", "The run's outputs pass the data check", ["run"], "submission=ingest-v2.4", "validate"),
    gate("publish", "Publish the validated outputs", ["validate"]),
    seat("report", "lead", "Write the release report", ["publish"]),
  ] }),
};

/** Dry-run adapter. Plain script waits return the preset chosen in Simulate (default: not yet). `job-status` waits read a
 *  simulator per flow, on the real clock; a nightly backfill holds eu-west until you free it, and the run is submitted on its
 *  own once the release is approved, with the revision you approved. The simulator lives in memory: a plugin reload resets it. */
export class DryAdapter implements Adapter {
  presets = new Map<string, DryCheck>();
  private sims = new Map<string, RemoteJobSim>();
  constructor(private now: () => number, private flow: (id: string) => Flow | undefined) {}

  sim(flowId: string) {
    let s = this.sims.get(flowId);
    if (!s) { s = new RemoteJobSim(this.now); s.hold("eu-west", "nightly-backfill #4821", 24 * 60); this.sims.set(flowId, s); }
    return s;
  }

  /** Simulated seat copies: isolation key -> flow id. Cleanup drops a flow's copies. */
  copies = new Map<string, string>();
  async launch(cmd: Extract<Command, { kind: "launch" }>) {
    if (cmd.isolation) this.copies.set(cmd.isolation.key, cmd.flowId);
    return { agentId: `dry-${createHash("sha256").update(cmd.opKey).digest("hex").slice(0, 8)}` };
  }
  async cleanup(cmd: Extract<Command, { kind: "cleanup" }>) { for (const [k, f] of this.copies) if (f === cmd.flowId) this.copies.delete(k); }
  /** Simulated: refused while a copy of the flow is kept (a done flow with a failed step), else every listed branch is gone. */
  private gone = new Set<string>();
  async deleteBranches(cmd: Extract<Command, { kind: "delete_branches" }>) {
    if ([...this.copies.values()].includes(cmd.flowId)) throw new DefiniteFailure("Dry run: this flow's seat copies are still open. Archive them first.");
    const deleted = cmd.branches.filter((b) => !this.gone.has(b));
    for (const b of deleted) this.gone.add(b);
    return { deleted };
  }
  async send() {}
  async check(cmd: Extract<Command, { kind: "check" }>) {
    if (!cmd.script) return { ok: true, remote: "running" as const };
    if (cmd.script.script !== STATUS_SCRIPT) return RESULTS[this.presets.get(`${cmd.flowId}/${cmd.waitId}`) ?? "not_yet"];
    const sim = this.sim(cmd.flowId);
    const t = target(cmd.script.args);
    if (t.submission && sim.findSubmission(t.submission) === null) {
      const f = this.flow(cmd.flowId);
      const approved = Object.values(f?.nodes ?? {}).flatMap((n) => Object.entries(n.approval ?? {})).sort(([a], [b]) => Number(b === "build") - Number(a === "build"));
      sim.submit(t.submission, approved[0]?.[1].digest ?? "unknown", t.env ?? "eu-west", { resource: t.lease ?? "eu-west", minutes: 240 });
    }
    const r = sim.run(cmd.script.args);
    return scriptResult(STATUS_SCRIPT, r.code, r.line);
  }
  async deliver(cmd: { opKey: string }) { return { receipt: `dry-${cmd.opKey}` }; }
  async permit() { return { already: false }; }
  async inspect() { return { found: false as const }; }

  /** A change on the simulated remote side, as an operator or a fault would cause it. */
  apply(flowId: string, op: DryOp) {
    const sim = this.sim(flowId);
    const ours = sim.jobs.filter((j) => j.state === "running" || j.state === "queued").at(-1) ?? sim.jobs.at(-1);
    if (op === "free_lease") { const h = sim.lease("eu-west"); if (h && !sim.jobs.some((j) => j.id === h.holder)) sim.release("eu-west"); }
    else if (op === "lose_lease") sim.steal("eu-west", "manual-fix by on-call");
    else if (op === "forget_submission") sim.forget("ingest-v2.4");
    else if (op === "finish_run" && ours) sim.finish(ours.id);
    else if (op === "finish_run_bad_data" && ours) { sim.failData(ours.id, "Row count −18% vs yesterday (tolerance ±5%)"); sim.finish(ours.id); }
    else if (op === "restore") {
      sim.forgotten.clear(); sim.badData.clear();
      const h = sim.lease("eu-west");
      if (h && !sim.jobs.some((j) => j.id === h.holder)) sim.release("eu-west");
    }
  }
}
