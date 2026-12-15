// Executes outbox commands through an adapter and feeds results back as events.
import type { Command, DataCheck, EngineEvent, Lease, SubmissionFact } from "../../shared/domain";
import type { Store } from "../store";

/** `exit`, `output` and `reason` come from a script check: its exit code, last stdout line, and why it failed. */
export type CheckResult = { ok: boolean; remote?: "running" | "succeeded" | "failed"; progress?: number; lease?: Lease; exit?: number; output?: string; reason?: string; submission?: SubmissionFact; revision?: string; dataCheck?: DataCheck };
/** What a lost receipt looks like after inspecting the remote side. */
export type Inspection = { found: true; agentId?: string; receipt?: string } | { found: false } | { inconclusive: string };

/** Only operations proven in step 1. Implementations must pass `opKey` as the remote idempotency key. */
export interface Adapter {
  launch(cmd: Extract<Command, { kind: "launch" }>): Promise<{ agentId: string; mode?: string }>;
  send(cmd: Extract<Command, { kind: "send" }>): Promise<void>;
  check(cmd: Extract<Command, { kind: "check" }>): Promise<CheckResult>;
  deliver(cmd: Extract<Command, { kind: "deliver" }>): Promise<{ receipt: string }>;
  /** Answers a tool permission only if it is still pending; `already` when it was resolved elsewhere. Never responds twice. */
  permit(cmd: Extract<Command, { kind: "permit" }>): Promise<{ already: boolean }>;
  /** Archives the flow's seat copies; already archived ones count as done. */
  cleanup(cmd: Extract<Command, { kind: "cleanup" }>): Promise<void>;
  /** Deletes the listed seat branches that still exist; a DefiniteFailure while a copy is open. Already deleted counts as done. */
  deleteBranches(cmd: Extract<Command, { kind: "delete_branches" }>): Promise<{ deleted: string[] }>;
  inspect(cmd: Command): Promise<Inspection>;
}

/** A definite refusal (bad request, policy). Anything else thrown is treated as a possibly-applied effect. */
export class DefiniteFailure extends Error {}

/** After this many tries that inspection says never happened, stop retrying and ask for reconciliation. */
export const MAX_TRIES = 3;

export class Runner {
  private draining: Promise<number> | null = null;

  constructor(private store: Store, private adapter: Adapter, private now: () => number) {}

  ingest(ev: Omit<EngineEvent, "at"> & { at?: number }) {
    return this.store.append({ ...ev, at: ev.at ?? this.now() } as EngineEvent);
  }

  tick() {
    const at = this.now();
    return this.ingest({ type: "clock.tick", key: `tick:${at}`, flowId: "*", at });
  }

  /** Run every runnable pending command. Single-flight: a second call joins the running drain. */
  drain(): Promise<number> {
    if (!this.draining) this.draining = this.drainLoop().finally(() => { this.draining = null; });
    return this.draining;
  }

  private async drainLoop(): Promise<number> {
    let ran = 0;
    for (;;) {
      const rows = this.store.outbox("pending").filter((r) => this.gate(r.cmd) === "run");
      if (!rows.length) break;
      for (const row of rows) {
        if (!this.store.claim(row.opKey)) continue; // another process took it
        await this.execute(row.cmd);
        ran += 1;
      }
    }
    for (const row of this.store.outbox("pending")) if (this.gate(row.cmd) === "drop") this.store.mark(row.opKey, "dropped");
    return ran;
  }

  /** Launches and sends follow the flow state: held while paused, dropped once cancelled. A check runs only while its wait
   *  still expects it: a check queued before a cancel, a Stop the release or the end of the wait never reaches the remote. */
  private gate(cmd: Command): "run" | "hold" | "drop" {
    if (cmd.kind === "check") return this.store.state.flows[cmd.flowId]?.waits[cmd.waitId]?.inflight === cmd.opKey ? "run" : "drop";
    if (cmd.kind !== "launch" && cmd.kind !== "send") return "run";
    const state = this.store.state.flows[cmd.flowId]?.state;
    return state === "cancelled" ? "drop" : state === "paused" ? "hold" : "run";
  }

  /** After a restart: settle every command that may or may not have taken effect, before scheduling anything new. */
  async recover() {
    for (const row of this.store.outbox("dispatching")) {
      const cmd = row.cmd;
      // Read-only or idempotent, so it is run again. Script checks must therefore be read-only too (docs/progress.md).
      if (cmd.kind === "check" || cmd.kind === "reconcile" || cmd.kind === "cleanup" || cmd.kind === "delete_branches") { this.store.mark(cmd.opKey, "pending"); continue; }
      const seen = await this.adapter.inspect(cmd).catch((x) => ({ inconclusive: String(x) }) as Inspection);
      this.settle(cmd, seen, "lost at restart");
    }
    await this.drain();
  }

  private async execute(cmd: Command) {
    try {
      if (cmd.kind === "launch") this.result(cmd, { type: "attempt.launched", attemptId: cmd.attemptId, ...(await this.adapter.launch(cmd)) });
      else if (cmd.kind === "send") { await this.adapter.send(cmd); this.store.mark(cmd.opKey, "done"); }
      else if (cmd.kind === "check") this.result(cmd, { type: "wait.checked", waitId: cmd.waitId, ...(await this.adapter.check(cmd)) });
      else if (cmd.kind === "deliver") this.result(cmd, { type: "merge.receipt", opKey: cmd.opKey, receipt: (await this.adapter.deliver(cmd)).receipt });
      else if (cmd.kind === "permit") this.permitted(cmd, (await this.adapter.permit(cmd)).already);
      else if (cmd.kind === "cleanup") { await this.adapter.cleanup(cmd); this.store.mark(cmd.opKey, "done"); }
      else if (cmd.kind === "delete_branches") this.result(cmd, { type: "branches.deleted", opKey: cmd.opKey, deleted: (await this.adapter.deleteBranches(cmd)).deleted });
      else this.store.mark(cmd.opKey, "done"); // reconcile: shown to the user from the engine state
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (cmd.kind === "check") return this.result(cmd, { type: "wait.checked", waitId: cmd.waitId, ok: false });
      if (e instanceof DefiniteFailure) {
        if (cmd.kind === "launch") return this.result(cmd, { type: "attempt.launch_failed", attemptId: cmd.attemptId, error: msg });
        return this.result(cmd, { type: "op.failed", opKey: cmd.opKey, error: msg });
      }
      const seen = await this.adapter.inspect(cmd).catch((x) => ({ inconclusive: String(x) }) as Inspection);
      this.settle(cmd, seen, msg);
    }
  }

  /** Decide from an inspection: adopt what happened, retry what never happened (with the same opKey), or ask a human. */
  private settle(cmd: Command, seen: Inspection, note: string) {
    if ("inconclusive" in seen) return this.uncertain(cmd, `${note}; ${seen.inconclusive}`);
    if (!seen.found) {
      if (this.store.tries(cmd.opKey) >= MAX_TRIES) return this.uncertain(cmd, `${note}; ${MAX_TRIES} tries did not take effect`);
      return this.store.mark(cmd.opKey, "pending");
    }
    if (cmd.kind === "launch") this.result(cmd, { type: "attempt.launched", attemptId: cmd.attemptId, agentId: seen.agentId! });
    else if (cmd.kind === "deliver") this.result(cmd, { type: "merge.receipt", opKey: cmd.opKey, receipt: seen.receipt ?? "found on inspect" });
    else if (cmd.kind === "permit") this.permitted(cmd, true);
    else this.store.mark(cmd.opKey, "done");
  }

  private result(cmd: Command, body: Record<string, unknown> & { type: EngineEvent["type"] }) {
    this.store.append({ ...body, key: `${cmd.opKey}:result`, flowId: cmd.flowId, at: this.now() } as EngineEvent, { opKey: cmd.opKey, status: "done" });
  }

  /** Same key as the host's permission.after hook, so whichever arrives second is a duplicate. */
  private permitted(cmd: Extract<Command, { kind: "permit" }>, already: boolean) {
    this.store.append({ type: "permission.resolved", key: `perm:${cmd.agentId}:${cmd.requestId}:resolved`, flowId: cmd.flowId, at: this.now(), agentId: cmd.agentId, requestId: cmd.requestId, behavior: already ? "unknown" : cmd.behavior, by: already ? "elsewhere" : "flows" }, { opKey: cmd.opKey, status: "done" });
  }

  private uncertain(cmd: Command, note: string) {
    this.store.append({ type: "op.uncertain", key: `${cmd.opKey}:uncertain`, flowId: cmd.flowId, at: this.now(), opKey: cmd.opKey, note }, { opKey: cmd.opKey, status: "uncertain" });
  }
}
