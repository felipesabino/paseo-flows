// The daemon-side runner: one store, one engine, one adapter. Starts when Paseo first hands the plugin its SDK.
import type { PaseoApi } from "@getpaseo/client";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { execCommand, type PluginHookEvents } from "@getpaseo/plugin/server";
import type { EngineEvent, Origin, Plan, Profile, TurnUsage } from "../shared/domain";
import { isEnabled, openPermissions, SCRIPTS_DIR } from "../shared/domain";
import { type Continue, parseContinue, parsePlan, parseReport, planContract, ReportSchema } from "../shared/report";
import type { CatalogView, Snapshot, UserAction } from "../shared/rpc";
import { checkDraft, disableRefusal, enableRefusal, type HostCatalog, latestProfiles } from "../shared/profiles";
import type { Adapter } from "./engine/runner";
import { Runner } from "./engine/runner";
import type { Report } from "../shared/report";
import { describePermission, lastTurnText, lastTurnUsage, PaseoAdapter, pendingPermissions, seatExecution, workspaceDir } from "./paseo-adapter";
import type { ExecItem, ExecutionView } from "../shared/execution";
import { midTurn } from "./engine/nodes";
import { inspectScript, listScripts, type ScriptInfo, stopScripts } from "./scripts";
import { DEMO_PLANS, DryAdapter, type DryCheck, type DryOp, dryScript } from "./dry";
import { DRY_OPS } from "../shared/rpc";
import { Store } from "./store";
import { log } from "./log";
import { admitPlan, blinded, branchFor, hostCaps, ISOLATED_ACCESS } from "../shared/templates";
import { findWorktree, seatRepoState } from "./seat-repo";

/** Default profiles from handoff contract 3. Saving one creates a new version. A seed id missing from the store is added at start. */
const SEED: Omit<Profile, "v">[] = [
  { id: "buyer", name: "Buyer", provider: "codex", role: "research", access: "webAndOwnReports" },
  { id: "analyst", name: "Analyst", provider: "claude", role: "research", access: "webAndOwnReports" },
  { id: "builder", name: "Builder", provider: "claude", role: "implementation", access: "isolatedWorktree" },
  { id: "challenger", name: "Challenger", provider: "codex", role: "review", access: "disposableTestCopy" },
  { id: "verifier", name: "Verifier", provider: "claude", role: "verification", access: "disposableTestCopy" },
  { id: "lead", name: "Lead", provider: "claude", role: "synthesis", access: "reports" },
  { id: "designer", name: "Designer", provider: "claude", role: "implementation", access: "isolatedWorktree", instructions: "Use for steps that add or change a UI. Before code, write a static HTML prototype of each new or changed screen in prototypes/<feature>/ (inline CSS and JS, no network). Add an HTML UI test file that loads the prototype and checks its key states. Take a PNG snapshot of each state with a headless browser if one is available; else say so. Commit the prototype, the test and the snapshots on your branch. In your report, list each file path and what each snapshot shows." },
];
/** Dry run: the host's providers and models are fixed, so the screens and the walkthroughs are deterministic. */
const DRY_CATALOG: CatalogView = {
  dry: true,
  providers: [
    { id: "claude", models: [{ id: "claude-haiku-5-5", label: "Claude Haiku 5.5" }, { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" }] },
    { id: "codex", models: [{ id: "gpt-6-luna", label: "GPT-6 Luna" }] },
  ],
};

const minutes = () => Date.now() / 60000;
const TICK_MS = 30_000;

export class FlowsRuntime {
  readonly store: Store;
  private runner: Runner | null = null;
  private dryAdapter = new DryAdapter(minutes, (id) => this.store.state.flows[id]);
  private paseo: PaseoApi | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<(s: Snapshot) => void>();
  /** Dry run: while <dir>/dry-run exists, no agent is created or messaged. For UI walkthroughs on fakes. */
  readonly dry: boolean;

  constructor(private dir = process.env.PASEO_FLOWS_DIR ?? join(homedir(), ".paseo-flows")) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.dry = existsSync(join(dir, "dry-run"));
    this.store = new Store(join(dir, this.dry ? "flows-dry.db" : "flows.db")); // dry flows never mix with live ones
    const known = new Set(this.store.profiles().map((p) => p.id)); // profiles are never deleted, so a missing seed id is new
    for (const p of SEED) if (!known.has(p.id)) this.store.saveProfile(p);
  }

  /** Risk R1: the SDK exists only inside hooks and handlers. The first one to arrive starts the runner. */
  attach(paseo: PaseoApi) {
    if (this.paseo || this.stopped) return; // a hook that fires after stop must not start the timer again
    this.paseo = paseo;
    const adapter: Adapter = this.dry ? this.dryAdapter : new PaseoAdapter(paseo, (id) => this.store.state.flows[id]?.origin, join(this.dir, "media"));
    this.runner = new Runner(this.store, adapter, minutes);
    if (this.dry) log.info("dry run: no agent will be created or messaged");
    void this.runner.recover().then(() => { this.changed(); return this.reconcilePermissions(); }, (e) => log.error("recover failed", e));
    this.timer = setInterval(() => { this.runner!.tick(); void this.drain(); void this.reconcilePermissions(); }, TICK_MS);
  }

  private stopped = false;
  /** Plugin unload: stop the timer, drop subscribers, kill running scripts, close the database. Owned resources only. */
  stop() {
    if (this.stopped) return;
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.listeners.clear();
    stopScripts();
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
    if (this.stopped) return; // a recover or drain that ends after stop must not read the closed database
    const s = this.snapshot();
    for (const fn of this.listeners) fn(s);
  }

  private async drain() {
    if (!this.runner || this.stopped) return;
    try { if (await this.runner.drain()) this.changed(); } catch (e) { log.error("drain failed", e); }
  }

  private ingest(ev: Omit<EngineEvent, "at">) {
    if (this.stopped) return { applied: false, rejected: "Flows is stopping.", commands: [] };
    const r = this.store.append({ ...ev, at: minutes() } as EngineEvent);
    if (r.applied) { this.changed(); void this.drain(); }
    return r;
  }

  act(a: UserAction) {
    const r = this.ingest(a as unknown as Omit<EngineEvent, "at">);
    return { applied: r.applied || !!r.duplicate, rejected: r.rejected };
  }

  /** No `agentId` (/flow-new from a fresh session): a new planner chat in the workspace becomes the origin. */
  async requestPlan(input: Omit<Origin, "agentId" | "cwd"> & { agentId?: string }, goal: string, template: keyof typeof DEMO_PLANS = "research") {
    if (this.dry) return this.devSeed({ ...input, agentId: input.agentId ?? "" }, goal, template);
    const id = `draft-${randomUUID().slice(0, 8)}`;
    const contract = planContract(goal, latestProfiles(this.store.profiles()).filter(isEnabled));
    const agentId = input.agentId ?? (await this.paseo!.workspaces.ref(input.workspaceId).agents.create({ config: { provider: await this.plannerModel() }, title: "Flow planner", idempotencyKey: `${id}/planner` })).id;
    const origin = { ...input, agentId };
    const cwd = await workspaceDir(this.paseo!, origin.workspaceId, origin.agentId);
    // The draft is saved before the contract is sent, so the planner's first turn finds it.
    this.store.saveDraft({ id, origin: { ...origin, ...(cwd ? { cwd } : {}) }, goal, status: "requested", created: minutes() });
    await this.paseo!.agents.ref(agentId).send(contract, { activeTurnBehavior: "queue" });
    this.changed();
    return { draftId: id };
  }

  /** The daemon wants "provider/model": Claude's default model, else its first selectable one. */
  private async plannerModel() {
    const models = ((await this.paseo!.providers.listModels("claude" as never)).models ?? []).filter((m) => m.isSelectable !== false);
    const m = models.find((x) => (x as { isDefault?: boolean }).isDefault) ?? models[0];
    if (!m) throw new Error("/flow-new needs the Claude provider, and it lists no model.");
    return `claude/${m.id}`;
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
    // Budget cap, template version, roles, candidate isolation and capabilities: checked here, not on replay.
    const copies = !!d.origin.cwd && (await execCommand("git", ["rev-parse", "--is-inside-work-tree"], { cwd: d.origin.cwd, timeout: 10_000 }).then(() => true, () => false));
    const admit = admitPlan(plan, this.store.profiles(), hostCaps(this.dry, copies));
    if (admit.errors.length) return { rejected: admit.errors.join(" ") };
    const flowId = `flow-${draftId.slice(6)}`;
    const contextHash = createHash("sha256").update(JSON.stringify(plan)).digest("hex").slice(0, 12);
    const r = this.ingest({ type: "flow.created", key: `${flowId}:created`, flowId, origin: d.origin, plan, contextHash, profiles: this.store.profiles() } as Omit<EngineEvent, "at">);
    if (r.rejected) return { rejected: r.rejected };
    this.store.saveDraft({ ...d, plan, status: "launched" });
    this.changed();
    return { flowId };
  }

  /** Starts a drafted next flow-plan in a new flow, reusing the parent flow's origin and running all launch checks. */
  async startNextFlow(fromFlowId: string, plan: Plan) {
    const parent = this.store.state.flows[fromFlowId];
    if (!parent) return { rejected: `Unknown flow ${fromFlowId}.` };
    const draftId = `draft-${randomUUID().slice(0, 8)}`;
    this.store.saveDraft({ id: draftId, origin: parent.origin, goal: plan.goal, status: "proposed", plan, created: minutes() });
    const res = await this.launch(draftId, plan);
    if (res.rejected) {
      this.store.deleteDraft(draftId);
      this.changed();
    }
    return res;
  }

  /** Finished sessions do not change: their items are read once. A live session is read again on each call. */
  private execCache = new Map<string, ExecItem[]>();
  /** Each seat session's subagents and background tasks, by node. A candidate still blind shows nothing: subagents would reveal its provider. */
  async execution(flowId: string): Promise<ExecutionView> {
    const f = this.store.state.flows[flowId];
    if (!f || this.dry || !this.paseo) return {};
    const out: ExecutionView = {};
    await Promise.all(Object.values(f.nodes).filter((n) => n.spec.kind === "seat" && !blinded(f, n.spec.id)).map(async (n) => {
      const seats = new Map<string, number[]>();
      for (const a of n.attempts.map((id) => f.attempts[id])) if (a.agentId) seats.set(a.agentId, [...(seats.get(a.agentId) ?? []), a.n]);
      const live = midTurn(f, n) ? [...seats.keys()].at(-1) : undefined; // only the latest session can still be running
      out[n.spec.id] = await Promise.all([...seats].map(async ([agentId, attempts]) => {
        let items = this.execCache.get(agentId);
        if (!items || agentId === live) {
          items = await seatExecution(this.paseo!, agentId).catch((e) => (log.error("execution read failed", e), []));
          if (agentId !== live && !items.some((i) => i.status === "running")) this.execCache.set(agentId, items); // a background task can outlive the turn
        }
        return { agentId, attempts, items };
      }));
    }));
    return out;
  }

  /** The host's providers, and each one's models. Dry run: the fixed catalog. */
  async catalog(): Promise<CatalogView> {
    if (this.dry) return DRY_CATALOG;
    const available = await this.paseo!.providers.listAvailable();
    const providers = await Promise.all(available.providers.filter((p) => p.available).map(async (p) => {
      const m = await this.paseo!.providers.listModels(p.provider as never);
      return { id: p.provider, models: (m.models ?? []).filter((x) => x.isSelectable !== false).map((x) => ({ id: x.id, label: x.label })), ...(m.error ? { error: m.error } : {}) };
    }));
    return { dry: false, providers };
  }

  /** The catalog as the profile checks read it: ids only. */
  private async hostCatalog(): Promise<HostCatalog> {
    const c = await this.catalog();
    return { providers: c.providers.map((p) => ({ id: p.id, models: p.models.map((m) => m.id) })) };
  }

  /** Add (a new id) or update (a new version of an existing id). Every refusal names what to change. */
  async saveProfile(input: unknown, mode: "add" | "update") {
    const profiles = this.store.profiles();
    const r = checkDraft(input, await this.hostCatalog(), profiles, mode);
    if (!r.ok) return { rejected: r.errors.join(" ") };
    const latest = latestProfiles(profiles).find((p) => p.id === r.draft.id);
    // Saving keeps the enabled state of the version it replaces: a disabled profile stays disabled until enabled.
    const profile = this.store.saveProfile({ ...r.draft, enabled: latest ? isEnabled(latest) : true });
    this.changed();
    return { profile };
  }

  /** Disable or enable: a new version with the flag changed, so flows that pinned the old version keep it. */
  async setProfileEnabled(id: string, enabled: boolean) {
    const latest = latestProfiles(this.store.profiles()).find((p) => p.id === id);
    if (!latest) return { rejected: `Profile "${id}" does not exist.` };
    if (enabled) {
      const why = enableRefusal(latest, await this.hostCatalog());
      if (why) return { rejected: why };
    } else {
      if (!isEnabled(latest)) return { rejected: `Profile "${id}" is already disabled.` };
      const why = disableRefusal(id, Object.values(this.store.state.flows));
      if (why) return { rejected: why };
    }
    const { v: _version, ...rest } = latest;
    const profile = this.store.saveProfile({ ...rest, enabled });
    this.changed();
    return { profile };
  }

  /** agent.turn.after: turn a worker's final message into an engine event; an origin's into a proposed plan. */
  async onTurn(paseo: PaseoApi, agent: { id: string; metadata?: Record<string, unknown> | null }, turnId: string | null, outcome: { kind: string; error?: { message: string }; reason?: string }) {
    this.attach(paseo);
    const flowId = agent.metadata?.["flow.id"];
    if (typeof flowId === "string" && turnId) return this.onWorkerTurn(paseo, flowId, agent.id, turnId, outcome);
    const draft = this.store.drafts().find((d) => d.status === "requested" && d.origin.agentId === agent.id);
    if (!draft) return this.onOriginTurn(paseo, agent.id, turnId, outcome);
    if (outcome.kind !== "completed") return;
    const p = parsePlan(await lastTurnText(paseo, agent.id));
    if (!p.ok) { log.info(`origin ${agent.id} turn ended without a plan: ${p.error}`); return; } // wait for the next turn
    this.store.saveDraft({ ...draft, status: "proposed", plan: p.plan });
    this.changed();
  }

  /** A turn of a chat that started a flow: a flow-continue block becomes follow-ups, forks or added seats in that flow.
   *  Only a refusal is sent back, so a good block costs the chat no extra turn. */
  private async onOriginTurn(paseo: PaseoApi, agentId: string, turnId: string | null, outcome: { kind: string }) {
    if (outcome.kind !== "completed" || !Object.values(this.store.state.flows).some((f) => f.origin.agentId === agentId)) return;
    const c = parseContinue(await lastTurnText(paseo, agentId));
    if (!c) return;
    const errors = c.ok ? this.applyContinue(agentId, turnId ?? randomUUID(), c.value) : [c.error];
    if (errors.length) await paseo.agents.ref(agentId).send(`Flows did not apply part of your flow-continue block:\n${errors.map((e) => `- ${e}`).join("\n")}\nFix the block and reply with it again, or tell the user.`, { activeTurnBehavior: "queue" }).catch((e) => log.error("continue refusal not sent", e));
  }

  /** Each step is its own event, keyed by the turn, so a replayed turn applies nothing twice. Returns the refusals. */
  applyContinue(agentId: string, turnId: string, c: Continue): string[] {
    const f = this.store.state.flows[c.flowId];
    if (!f || f.origin.agentId !== agentId) return [`${c.flowId} is not a flow this chat started.`];
    // Each new seat is a launch: refuse the block up front, or the flow would stall on "Launch budget used" with no word to the chat.
    const unlaunched = Object.values(f.nodes).filter((n) => n.spec.kind === "seat" && !n.attempts.length && !["cancelled", "failed", "skipped"].includes(n.status)).length;
    const want = c.steps.filter((s) => s.type !== "followup").length;
    if (f.budget.launchesUsed + unlaunched + want > f.budget.launches) return [`The flow has ${f.budget.launches - f.budget.launchesUsed - unlaunched} launches left and the block adds ${want} seats. Use follow-ups, fewer seats, or start a new flow.`];
    return c.steps.flatMap((s, i) => {
      const key = `continue:${agentId}:${turnId}:${i}`;
      // A fork without a profile keeps the profile of the step it forks.
      const node = s.type === "fork" && !s.node.profile && s.node.forkOf ? { ...s.node, profile: f.nodes[s.node.forkOf]?.spec.profile } : s.type === "followup" ? undefined : s.node;
      const ev = s.type === "followup" ? { type: "node.followup", key, flowId: f.id, nodeId: s.node, text: s.text } : { type: s.type === "fork" ? "node.forked" : "node.added", key, flowId: f.id, node };
      const r = this.ingest(ev as Omit<EngineEvent, "at">);
      return r.rejected ? [`Step ${i + 1} (${s.type}): ${r.rejected}`] : [];
    });
  }

  /** agent.permission.before: a seat's session waits on a tool permission. */
  onPermission(agent: { id: string; metadata?: Record<string, unknown> | null }, request: PluginHookEvents["agent.permission.before"]["request"]) {
    const flowId = agent.metadata?.["flow.id"];
    if (typeof flowId !== "string") return;
    const f = this.store.state.flows[flowId];
    const node = f && Object.values(f.attempts).find((a) => a.agentId === agent.id)?.nodeId;
    const blind = !!node && blinded(f, node);
    return this.ingest({ type: "permission.requested", key: `perm:${agent.id}:${request.id}`, flowId, agentId: agent.id, requestId: request.id, ...describePermission(request, blind) } as Omit<EngineEvent, "at">);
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
    if (this.dry || !this.paseo || this.reconciling || this.stopped) return;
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
          } catch (e) { log.error(`permission check for ${agentId} failed`, e); }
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
    const usage = await lastTurnUsage(paseo, agentId).catch((e) => { log.error("usage read failed", e); return undefined; });
    const tool = this.store.takeToolReport(agentId, turnId); // after the await: a reload in between keeps the report
    if (outcome.kind !== "completed") {
      return this.ingest({ type: "turn.completed", key, flowId, agentId, turnId, outcome: outcome.kind === "canceled" ? "canceled" : "failed", error: outcome.error?.message ?? outcome.reason, usage } as Omit<EngineEvent, "at">);
    }
    const repo = await this.checkSeatRepo(flowId, agentId).catch((e) => { log.error("repo check failed", e); return undefined; });
    if (tool) return this.applyReport(flowId, agentId, turnId, tool, usage, "tool", repo);
    const r = parseReport(await lastTurnText(paseo, agentId));
    if (!r.ok) return this.ingest({ type: "turn.completed", key, flowId, agentId, turnId, outcome: "failed", error: `${r.error} The flow_report tool was not called either.`, usage } as Omit<EngineEvent, "at">);
    return this.applyReport(flowId, agentId, turnId, r.report, usage, "block", repo);
  }

  /** Check if the seat's isolated copy has committed work and a clean tree. Skips seats without `spec.check` or non-isolated access. */
  private async checkSeatRepo(flowId: string, agentId: string): Promise<{ committed: boolean; clean: boolean; detail?: string } | undefined> {
    const f = this.store.state.flows[flowId];
    if (!f) return undefined;
    const attempt = Object.values(f.attempts).filter((a) => a.agentId === agentId).sort((a, b) => b.n - a.n)[0];
    if (!attempt) return undefined;
    const node = f.nodes[attempt.nodeId];
    if (!node?.spec.check) return undefined;
    const profile = f.profiles[attempt.profile];
    if (!profile || !ISOLATED_ACCESS.includes(profile.access)) return undefined;
    const cwd = f.origin.cwd;
    if (!cwd) return undefined;
    const branch = branchFor(`${f.id}/${attempt.id}`);
    try {
      const seatCwd = await findWorktree(cwd, branch);
      if (!seatCwd) return undefined;
      return await seatRepoState(seatCwd, node.spec.check.deliverable);
    } catch {
      return undefined;
    }
  }

  // ---------- dry run only ----------
  private devSeed(origin: Origin, goal: string, template: keyof typeof DEMO_PLANS) {
    const plan = DEMO_PLANS[template](goal);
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

  /** Dry run only: the next check of this script wait returns `result` (or the remote job simulator changes), and it runs now. */
  devCheck(flowId: string, waitId: string, result: DryCheck | DryOp) {
    if (!this.dry) return { applied: false, rejected: "Only in dry run." };
    if ((DRY_OPS as readonly string[]).includes(result)) {
      this.dryAdapter.apply(flowId, result as DryOp);
      if (!this.store.state.flows[flowId]?.waits[waitId]) { this.changed(); return { applied: true }; } // the wait ended (a failed data check): a Recheck runs it again
    } else this.dryAdapter.presets.set(`${flowId}/${waitId}`, result as DryCheck);
    const r = this.ingest({ type: "wait.check_now", key: `dev-check:${randomUUID()}`, flowId, waitId } as Omit<EngineEvent, "at">);
    return { applied: r.applied, rejected: r.rejected };
  }

  /** Dry run only: the seat's session asks for a tool permission, as the agent.permission.before hook would report. */
  devPermission(flowId: string, nodeId: string) {
    if (!this.dry) return { applied: false, rejected: "Only in dry run." };
    const n = this.store.state.flows[flowId]?.nodes[nodeId];
    const a = n && this.store.state.flows[flowId].attempts[n.attempts[n.attempts.length - 1]];
    if (!a?.agentId) return { applied: false, rejected: `Step ${nodeId} has no session.` };
    // Codex-shaped on purpose: the card must show a neutral label, never "CodexBash".
    const request = { id: `dry-${randomUUID().slice(0, 8)}`, provider: "codex", name: "CodexBash", kind: "tool", detail: { type: "shell", command: "wc -l notes.txt" } } as PluginHookEvents["agent.permission.before"]["request"];
    const r = this.onPermission({ id: a.agentId, metadata: { "flow.id": flowId } }, request)!;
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

  private applyReport(flowId: string, agentId: string, turnId: string, rep: Report, usage?: TurnUsage, via?: "tool" | "block", repo?: { committed: boolean; clean: boolean; detail?: string }) {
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
      findings: rep.findings, summary: rep.summary, usage, via, ...(repo ? { repo } : {}),
    } as Omit<EngineEvent, "at">);
  }
}
