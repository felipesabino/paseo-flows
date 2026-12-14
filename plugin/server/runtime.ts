// The daemon-side runner: one store, one engine, one adapter. Starts when Paseo first hands the plugin its SDK.
import type { PaseoApi } from "@getpaseo/client";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PluginHookEvents } from "@getpaseo/plugin/server";
import type { Command, EngineEvent, Origin, Plan, Profile, TurnUsage } from "../shared/domain";
import { openPermissions, SCRIPTS_DIR } from "../shared/domain";
import { parsePlan, parseReport, planContract, ReportSchema } from "../shared/report";
import type { Snapshot, UserAction } from "../shared/rpc";
import type { Adapter, CheckResult } from "./engine/runner";
import { Runner } from "./engine/runner";
import type { Report } from "../shared/report";
import { describePermission, lastTurnText, lastTurnUsage, PaseoAdapter, pendingPermissions, workspaceDir } from "./paseo-adapter";
import { inspectScript, listScripts, NOT_YET, type ScriptInfo } from "./scripts";
import { Store } from "./store";

/** Default profiles from handoff contract 3. Saving one creates a new version. */
const SEED: Omit<Profile, "v">[] = [
  { id: "buyer", provider: "codex", role: "research", access: "webAndOwnReports" },
  { id: "analyst", provider: "claude", role: "research", access: "webAndOwnReports" },
  { id: "builder", provider: "claude", role: "implementation", access: "isolatedWorktree" },
  { id: "challenger", provider: "codex", role: "review", access: "disposableTestCopy" },
  { id: "verifier", provider: "claude", role: "verification", access: "disposableTestCopy" },
  { id: "lead", provider: "claude", role: "synthesis", access: "reports" },
];

const minutes = () => Date.now() / 60000;
const TICK_MS = 30_000;

type DryCheck = "not_yet" | "done" | "failed";
const DRY_CHECKS: Record<DryCheck, CheckResult> = {
  not_yet: { ok: true, remote: "running", exit: NOT_YET, output: "Dry run: script not run (simulated not yet)" },
  done: { ok: true, remote: "succeeded", exit: 0, output: "Dry run: simulated done" },
  failed: { ok: true, remote: "failed", exit: 1, output: "Dry run: simulated failure", reason: "Dry run: simulated failure" },
};
/** In dry run a script is never read or run; the preview shows this stand-in. */
const dryScript = (name: string): ScriptInfo => {
  const content = `#!/bin/sh\n# Dry run: Flows never reads or runs ${name}.\nexit ${NOT_YET}\n`;
  return { ok: true, name, path: `${SCRIPTS_DIR}/${name}`, content, sha256: createHash("sha256").update(content).digest("hex") };
};

/** Dry-run adapter: answers like Paseo, touches nothing. Script checks return the preset chosen in Simulate (default: not yet). */
class DryAdapter implements Adapter {
  presets = new Map<string, DryCheck>();
  async launch(cmd: { opKey: string }) { return { agentId: `dry-${createHash("sha256").update(cmd.opKey).digest("hex").slice(0, 8)}` }; }
  async send() {}
  async check(cmd: Extract<Command, { kind: "check" }>) { return cmd.script ? DRY_CHECKS[this.presets.get(`${cmd.flowId}/${cmd.waitId}`) ?? "not_yet"] : { ok: true, remote: "running" as const }; }
  async deliver(cmd: { opKey: string }) { return { receipt: `dry-${cmd.opKey}` }; }
  async permit() { return { already: false }; }
  async inspect() { return { found: false as const }; }
}

export class FlowsRuntime {
  readonly store: Store;
  private runner: Runner | null = null;
  private dryAdapter = new DryAdapter();
  private paseo: PaseoApi | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<(s: Snapshot) => void>();
  /** Dry run: while <dir>/dry-run exists, no agent is created or messaged. For UI walkthroughs on fakes. */
  readonly dry: boolean;

  constructor(dir = process.env.PASEO_FLOWS_DIR ?? join(homedir(), ".paseo-flows")) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.dry = existsSync(join(dir, "dry-run"));
    this.store = new Store(join(dir, this.dry ? "flows-dry.db" : "flows.db")); // dry flows never mix with live ones
    if (!this.store.profiles().length) for (const p of SEED) this.store.saveProfile(p);
  }

  /** Risk R1: the SDK exists only inside hooks and handlers. The first one to arrive starts the runner. */
  attach(paseo: PaseoApi) {
    if (this.paseo) return;
    this.paseo = paseo;
    const adapter: Adapter = this.dry ? this.dryAdapter : new PaseoAdapter(paseo, (id) => this.store.state.flows[id]?.origin);
    this.runner = new Runner(this.store, adapter, minutes);
    if (this.dry) console.log("[flows] dry run: no agent will be created or messaged");
    void this.runner.recover().then(() => { this.changed(); return this.reconcilePermissions(); }, (e) => console.error("[flows] recover failed", e));
    this.timer = setInterval(() => { this.runner!.tick(); void this.drain(); void this.reconcilePermissions(); }, TICK_MS);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.store.close();
  }

  snapshot(rejected?: string): Snapshot {
    return { now: this.store.state.now, flows: this.store.state.flows, drafts: this.store.drafts(), profiles: this.store.profiles(), dry: this.dry, rejected };
  }

  watch(fn: (s: Snapshot) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed() {
    const s = this.snapshot();
    for (const fn of this.listeners) fn(s);
  }

  private async drain() {
    if (!this.runner) return;
    try { if (await this.runner.drain()) this.changed(); } catch (e) { console.error("[flows] drain failed", e); }
  }

  private ingest(ev: Omit<EngineEvent, "at">) {
    const r = this.store.append({ ...ev, at: minutes() } as EngineEvent);
    if (r.applied) { this.changed(); void this.drain(); }
    return r;
  }

  act(a: UserAction) {
    const r = this.ingest(a as unknown as Omit<EngineEvent, "at">);
    return { applied: r.applied || !!r.duplicate, rejected: r.rejected };
  }

  async requestPlan(origin: Origin, goal: string) {
    if (this.dry) return this.devSeed(origin, goal);
    const cwd = await workspaceDir(this.paseo!, origin.workspaceId, origin.agentId);
    const draft = { id: `draft-${randomUUID().slice(0, 8)}`, origin: { ...origin, ...(cwd ? { cwd } : {}) }, goal, status: "requested" as const, created: minutes() };
    this.store.saveDraft(draft);
    const profiles = [...new Set(this.store.profiles().map((p) => p.id))];
    await this.paseo!.agents.ref(origin.agentId).send(planContract(goal, profiles), { activeTurnBehavior: "queue" });
    this.changed();
    return { draftId: draft.id };
  }

  /** A script in the origin workspace, checked (dry run: a stand-in, never read). */
  private script(cwd: string | undefined, name: string): Promise<ScriptInfo> {
    if (this.dry) return Promise.resolve(dryScript(name));
    if (!cwd) return Promise.resolve({ ok: false, name, error: "The origin workspace directory is unknown." });
    return inspectScript(cwd, name);
  }

  async scripts(draftId: string, names: string[]) {
    const d = this.store.drafts().find((x) => x.id === draftId);
    if (!d) return { scripts: [] };
    const listed = this.dry ? [dryScript("wait-ci")] : d.origin.cwd ? await listScripts(d.origin.cwd) : [];
    const extra = await Promise.all(names.filter((n) => !listed.some((s) => s.name === n)).map((n) => this.script(d.origin.cwd, n)));
    return { scripts: [...listed, ...extra], dir: d.origin.cwd };
  }

  async launch(draftId: string, input: Plan) {
    const d = this.store.drafts().find((x) => x.id === draftId);
    if (!d) return { rejected: `Unknown draft ${draftId}.` };
    if (d.status === "launched") return { rejected: "This plan was already launched." };
    // Each script step is checked now and its sha256 pinned; a check later fails the step if the file changed.
    const nodes: Plan["nodes"] = [];
    for (const n of input.nodes) {
      if (n.kind !== "adapter") { nodes.push(n); continue; }
      if (typeof n.adapter !== "object") return { rejected: `Step ${n.id} must name a script committed in ${SCRIPTS_DIR}.` };
      const info = await this.script(d.origin.cwd, n.adapter.script);
      if (!info.ok) return { rejected: `Step ${n.id}: ${info.error}` };
      nodes.push({ ...n, adapter: { ...n.adapter, sha256: info.sha256 } });
    }
    const plan = { ...input, nodes };
    const flowId = `flow-${draftId.slice(6)}`;
    const contextHash = createHash("sha256").update(JSON.stringify(plan)).digest("hex").slice(0, 12);
    const r = this.ingest({ type: "flow.created", key: `${flowId}:created`, flowId, origin: d.origin, plan, contextHash, profiles: this.store.profiles() } as Omit<EngineEvent, "at">);
    if (r.rejected) return { rejected: r.rejected };
    this.store.saveDraft({ ...d, plan, status: "launched" });
    this.changed();
    return { flowId };
  }

  saveProfile(p: Omit<Profile, "v">) {
    const saved = this.store.saveProfile(p);
    this.changed();
    return saved;
  }

  /** agent.turn.after: turn a worker's final message into an engine event; an origin's into a proposed plan. */
  async onTurn(paseo: PaseoApi, agent: { id: string; metadata?: Record<string, unknown> | null }, turnId: string | null, outcome: { kind: string; error?: { message: string }; reason?: string }) {
    this.attach(paseo);
    const flowId = agent.metadata?.["flow.id"];
    if (typeof flowId === "string" && turnId) return this.onWorkerTurn(paseo, flowId, agent.id, turnId, outcome);
    const draft = this.store.drafts().find((d) => d.status === "requested" && d.origin.agentId === agent.id);
    if (!draft || outcome.kind !== "completed") return;
    const p = parsePlan(await lastTurnText(paseo, agent.id));
    if (!p.ok) { console.log(`[flows] origin ${agent.id} turn ended without a plan: ${p.error}`); return; } // wait for the next turn
    this.store.saveDraft({ ...draft, status: "proposed", plan: p.plan });
    this.changed();
  }

  /** agent.permission.before: a seat's session waits on a tool permission. */
  onPermission(agent: { id: string; metadata?: Record<string, unknown> | null }, request: PluginHookEvents["agent.permission.before"]["request"]) {
    const flowId = agent.metadata?.["flow.id"];
    if (typeof flowId !== "string") return;
    this.ingest({ type: "permission.requested", key: `perm:${agent.id}:${request.id}`, flowId, agentId: agent.id, requestId: request.id, ...describePermission(request) } as Omit<EngineEvent, "at">);
  }

  /** agent.permission.after: resolved anywhere. Closes the Flows action if Flows did not answer it. */
  onPermissionResolved(agent: { id: string; metadata?: Record<string, unknown> | null }, requestId: string, behavior: "allow" | "deny") {
    const flowId = agent.metadata?.["flow.id"];
    if (typeof flowId !== "string") return;
    this.ingest({ type: "permission.resolved", key: `perm:${agent.id}:${requestId}:resolved`, flowId, agentId: agent.id, requestId, behavior, by: "elsewhere" } as Omit<EngineEvent, "at">);
  }

  private reconciling = false;
  /** Hooks can be missed (plugin reload, daemon restart). Compare open seats with the host's pending permissions. */
  private async reconcilePermissions() {
    if (this.dry || !this.paseo || this.reconciling) return;
    this.reconciling = true;
    try {
      for (const f of Object.values(this.store.state.flows)) {
        if (f.state === "cancelled") continue;
        for (const n of Object.values(f.nodes)) {
          if (n.status !== "running" && n.status !== "needs_input") continue;
          const agentId = [...n.attempts].reverse().map((id) => f.attempts[id].agentId).find(Boolean);
          if (!agentId) continue;
          try {
            // Only requests open before the read may be closed by it: one the hook adds meanwhile is not in this list yet.
            const before = openPermissions(this.store.state.flows[f.id], n.spec.id).map((a) => `${a.id}:v${a.version}`);
            const pending = await pendingPermissions(this.paseo, agentId);
            for (const r of pending) this.onPermission({ id: agentId, metadata: { "flow.id": f.id } }, r);
            for (const a of openPermissions(this.store.state.flows[f.id], n.spec.id)) {
              if (!before.includes(`${a.id}:v${a.version}`) || pending.some((r) => r.id === a.permission!.requestId)) continue;
              this.ingest({ type: "permission.resolved", key: `perm:${agentId}:${a.permission!.requestId}:resolved:poll:v${a.version}`, flowId: f.id, agentId, requestId: a.permission!.requestId, behavior: "unknown", by: "elsewhere" } as Omit<EngineEvent, "at">);
            }
          } catch (e) { console.error(`[flows] permission check for ${agentId} failed`, e); }
        }
      }
    } finally { this.reconciling = false; }
  }

  /** The flow_report tool: validates the report and keeps it for the agent's current turn, replacing an earlier call. */
  async recordToolReport(paseo: PaseoApi, agent: { id: string; metadata?: Record<string, unknown> | null }, input: unknown): Promise<{ text: string; isError?: boolean }> {
    this.attach(paseo);
    const flowId = agent.metadata?.["flow.id"];
    const f = typeof flowId === "string" ? this.store.state.flows[flowId] : undefined;
    if (!f || !Object.values(f.attempts).some((a) => a.agentId === agent.id)) return { isError: true, text: "Only a seat of a running Flows flow can report." };
    const r = ReportSchema.safeParse(input);
    if (!r.success) return { isError: true, text: `Report not recorded: ${r.error.issues[0]?.path.join(".")} ${r.error.issues[0]?.message}. Fix it and call the tool again.` };
    const turnId = (await paseo.agents.ref(agent.id).refresh())?.agent.activeTurn?.turnId;
    if (!turnId) return { isError: true, text: "Report not recorded: no active turn was found. End your reply with a flow-report block instead." };
    this.store.saveToolReport(agent.id, turnId, r.data);
    return { text: "Report recorded for this turn. Calling the tool again replaces it. End your turn now; no flow-report block is needed." };
  }

  private async onWorkerTurn(paseo: PaseoApi, flowId: string, agentId: string, turnId: string, outcome: { kind: string; error?: { message: string }; reason?: string }) {
    const key = `turn:${agentId}:${turnId}`; // one key per turn: classified once
    const usage = await lastTurnUsage(paseo, agentId).catch((e) => { console.error("[flows] usage read failed", e); return undefined; });
    const tool = this.store.takeToolReport(agentId, turnId); // after the await: a reload in between keeps the report
    if (outcome.kind !== "completed") {
      return this.ingest({ type: "turn.completed", key, flowId, agentId, turnId, outcome: outcome.kind === "canceled" ? "canceled" : "failed", error: outcome.error?.message ?? outcome.reason, usage } as Omit<EngineEvent, "at">);
    }
    if (tool) return this.applyReport(flowId, agentId, turnId, tool, usage, "tool");
    const r = parseReport(await lastTurnText(paseo, agentId));
    if (!r.ok) return this.ingest({ type: "turn.completed", key, flowId, agentId, turnId, outcome: "failed", error: `${r.error} The flow_report tool was not called either.`, usage } as Omit<EngineEvent, "at">);
    return this.applyReport(flowId, agentId, turnId, r.report, usage, "block");
  }

  // ---------- dry run only ----------
  private devSeed(origin: Origin, goal: string) {
    const plan = { version: 1 as const, goal, done: "A sourced report with findings and limits", maxActive: 2, launchBudget: 12, pingBudget: 2, nodes: [
      { id: "B1", kind: "seat" as const, profile: "buyer", task: "International buyers of French data", needs: [], required: true },
      { id: "B2", kind: "seat" as const, profile: "analyst", task: "Solo data businesses", needs: [], required: true },
      { id: "B3", kind: "seat" as const, profile: "buyer", task: "Actual requests and purchasing budgets", needs: [], required: true },
      { id: "join", kind: "join" as const, task: "All branches report", needs: ["B1", "B2", "B3"], required: true },
    ] };
    const draft = { id: `draft-${randomUUID().slice(0, 8)}`, origin, goal, status: "proposed" as const, plan, created: minutes() };
    this.store.saveDraft(draft);
    this.changed();
    return { draftId: draft.id };
  }

  /** Dry run only: play a worker's turn ending, as if its final message held this report. */
  devTurn(flowId: string, nodeId: string, report: Report) {
    if (!this.dry) return { applied: false, rejected: "Only in dry run." };
    const n = this.store.state.flows[flowId]?.nodes[nodeId];
    const a = n && this.store.state.flows[flowId].attempts[n.attempts[n.attempts.length - 1]];
    if (!a?.agentId) return { applied: false, rejected: `Step ${nodeId} has no session.` };
    // Claude reports a $ figure, Codex does not: dry seats show both cost labels.
    const claude = Object.values(this.store.state.flows[flowId].profiles).find((p) => p.id === n.spec.profile)?.provider === "claude";
    const r = this.applyReport(flowId, a.agentId, `dry-${randomUUID().slice(0, 8)}`, report, { inputTokens: 1200, cachedInputTokens: 800, outputTokens: 300, ...(claude ? { costUsd: 0.042 } : {}) });
    return { applied: r.applied, rejected: r.rejected };
  }

  /** Dry run only: the next check of this script wait returns `result`, and it runs now. */
  devCheck(flowId: string, waitId: string, result: DryCheck) {
    if (!this.dry) return { applied: false, rejected: "Only in dry run." };
    this.dryAdapter.presets.set(`${flowId}/${waitId}`, result);
    const r = this.ingest({ type: "wait.check_now", key: `dev-check:${randomUUID()}`, flowId, waitId } as Omit<EngineEvent, "at">);
    return { applied: r.applied, rejected: r.rejected };
  }

  /** Dry run only: the seat's session asks for a tool permission, as the agent.permission.before hook would report. */
  devPermission(flowId: string, nodeId: string) {
    if (!this.dry) return { applied: false, rejected: "Only in dry run." };
    const n = this.store.state.flows[flowId]?.nodes[nodeId];
    const a = n && this.store.state.flows[flowId].attempts[n.attempts[n.attempts.length - 1]];
    if (!a?.agentId) return { applied: false, rejected: `Step ${nodeId} has no session.` };
    const requestId = `dry-${randomUUID().slice(0, 8)}`;
    const r = this.ingest({ type: "permission.requested", key: `perm:${a.agentId}:${requestId}`, flowId, agentId: a.agentId, requestId, tool: "Bash", summary: "wc -l notes.txt" } as Omit<EngineEvent, "at">);
    return { applied: r.applied, rejected: r.rejected };
  }

  deleteDraft(draftId: string) {
    const d = this.store.drafts().find((x) => x.id === draftId);
    if (!d) return { deleted: false, rejected: `Unknown draft ${draftId}.` };
    if (d.status === "launched") return { deleted: false, rejected: "A launched plan is part of its flow and cannot be deleted." };
    this.store.deleteDraft(draftId);
    this.changed();
    return { deleted: true };
  }

  private applyReport(flowId: string, agentId: string, turnId: string, rep: Report, usage?: TurnUsage, via?: "tool" | "block") {
    const key = `turn:${agentId}:${turnId}`;
    if (rep.status === "question") return this.ingest({ type: "turn.asked", key, flowId, agentId, turnId, question: rep.question, options: rep.options, multi: rep.multi, usage, via } as Omit<EngineEvent, "at">);
    if (rep.status === "failed") return this.ingest({ type: "turn.completed", key, flowId, agentId, turnId, outcome: "failed", error: rep.reason, usage, via } as Omit<EngineEvent, "at">);
    const f = this.store.state.flows[flowId];
    const node = Object.values(f?.attempts ?? {}).filter((a) => a.agentId === agentId).sort((a, b) => b.n - a.n)[0]?.nodeId;
    const rev = (node ? f.nodes[node].outputRev : 0) + 1;
    const body = JSON.stringify({ summary: rep.summary, findings: rep.findings });
    return this.ingest({
      type: "turn.completed", key, flowId, agentId, turnId, outcome: "completed", predicateMet: true,
      artifact: { uri: `flows://${flowId}/${node}/${rev}`, digest: `sha256:${createHash("sha256").update(body).digest("hex").slice(0, 16)}`, rev },
      findings: rep.findings, summary: rep.summary, usage, via,
    } as Omit<EngineEvent, "at">);
  }
}
