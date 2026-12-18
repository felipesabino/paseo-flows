// Client <-> daemon contracts for Flows.
import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import type { Flow, Origin, Plan, Profile } from "./domain";
import { PlanNodeSchema, PlanSchema, ProfileSchema } from "./domain";
import { ReportSchema } from "./report";
import type { ExecutionView } from "./execution";

export type DraftView = { id: string; origin: Origin; goal: string; status: "requested" | "proposed" | "invalid" | "launched"; plan?: Plan; error?: string; created: number };
/** Everything the screens render. The client never computes engine state itself. */
export type Snapshot = { now: number; flows: Record<string, Flow>; drafts: DraftView[]; profiles: Profile[]; dry: boolean; rejected?: string };
const SnapshotSchema = z.custom<Snapshot>((v) => typeof v === "object" && v !== null && "flows" in v);

const key = z.string().min(8).max(80); // client-generated, makes every user action idempotent
const flowId = z.string().min(1);

export const UserActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("action.answered"), key, flowId, actionId: z.string(), version: z.number().int(), choice: z.string().optional(), text: z.string().max(4000) }),
  z.object({ type: z.literal("node.followup"), key, flowId, nodeId: z.string(), text: z.string().min(1).max(4000) }),
  z.object({ type: z.literal("node.retry"), key, flowId, nodeId: z.string(), reason: z.string().max(1000).optional() }),
  z.object({ type: z.literal("node.rework"), key, flowId, nodeId: z.string(), note: z.string().max(2000).optional() }),
  z.object({ type: z.literal("node.forked"), key, flowId, node: PlanNodeSchema }),
  z.object({ type: z.literal("node.added"), key, flowId, node: PlanNodeSchema }),
  z.object({ type: z.literal("merge.previewed"), key, flowId, mergeId: z.string(), decisions: z.record(z.string(), z.enum(["accept", "defer", "reject", "challenge"])) }),
  z.object({ type: z.literal("merge.confirmed"), key, flowId, mergeId: z.string() }),
  z.object({ type: z.literal("flow.paused"), key, flowId }),
  z.object({ type: z.literal("flow.resumed"), key, flowId }),
  z.object({ type: z.literal("flow.cancelled"), key, flowId }),
  z.object({ type: z.literal("permission.answered"), key, flowId, actionId: z.string(), version: z.number().int(), behavior: z.enum(["allow", "deny"]), message: z.string().max(2000).optional() }),
  z.object({ type: z.literal("wait.check_now"), key, flowId, waitId: z.string() }),
  z.object({ type: z.literal("branches.delete_requested"), key, flowId }),
  z.object({ type: z.literal("op.reconciled"), key, flowId, opKey: z.string(), happened: z.boolean(), agentId: z.string().optional(), receipt: z.string().optional() }),
]);
export type UserAction = z.infer<typeof UserActionSchema>;

export const ActRpc = defineRpc({ name: "flows.act", input: UserActionSchema, output: z.object({ applied: z.boolean(), rejected: z.string().optional() }) });
export const SnapshotRpc = defineRpc({ name: "flows.snapshot", input: z.object({}), output: SnapshotSchema });
export const WatchSub = defineSubscription({ name: "flows.watch", input: z.object({}), event: SnapshotSchema });

export const RequestPlanRpc = defineRpc({
  name: "flows.request-plan",
  /** `template` is honored in dry run only: it picks the demo plan. */
  input: z.object({ origin: z.object({ hostId: z.string(), workspaceId: z.string(), agentId: z.string().optional() }), goal: z.string().min(1).max(2000), template: z.enum(["research", "pipeline"]).optional() }),
  output: z.object({ draftId: z.string() }),
});
export const LaunchRpc = defineRpc({
  name: "flows.launch",
  input: z.object({ draftId: z.string(), plan: PlanSchema }),
  output: z.object({ flowId: z.string().optional(), rejected: z.string().optional() }),
});
/** Starts a next flow-plan drafted by a finished seat in a new flow, reusing the parent flow's origin. */
export const StartNextFlowRpc = defineRpc({
  name: "flows.start-next-flow",
  input: z.object({ fromFlowId: z.string().min(1), plan: PlanSchema }),
  output: z.object({ flowId: z.string().optional(), rejected: z.string().optional() }),
});
/** What the host offers: each provider it configures, with its models. Dry run returns a fixed catalog. */
export type CatalogView = { dry: boolean; providers: { id: string; models: { id: string; label: string }[]; error?: string }[] };
export const CatalogRpc = defineRpc({ name: "flows.catalog", input: z.object({}), output: z.custom<CatalogView>((v) => typeof v === "object" && v !== null && "providers" in v) });
/** A profile save answers with the saved version, or every reason it was refused. Input is checked by the daemon (shared/profiles.ts). */
const ProfileResult = z.object({ profile: ProfileSchema.optional(), rejected: z.string().optional() });
export const AddProfileRpc = defineRpc({ name: "flows.add-profile", input: z.unknown(), output: ProfileResult });
export const SaveProfileRpc = defineRpc({ name: "flows.save-profile", input: z.unknown(), output: ProfileResult });
/** Disable or enable: a new version with the flag changed. Refused while a live flow has an open seat on a disabled profile. */
export const SetProfileEnabledRpc = defineRpc({ name: "flows.set-profile-enabled", input: z.object({ id: z.string().min(1).max(40), enabled: z.boolean() }), output: ProfileResult });

/** Dry run only: play a worker turn ending with this report. Refused when agents are live. */
export const DevTurnRpc = defineRpc({ name: "flows.dev-turn", input: z.object({ flowId: z.string(), nodeId: z.string(), report: ReportSchema }), output: z.object({ applied: z.boolean(), rejected: z.string().optional() }) });
/** Dry run only: the seat's session asks for a tool permission. */
export const DevPermissionRpc = defineRpc({ name: "flows.dev-permission", input: z.object({ flowId: z.string(), nodeId: z.string() }), output: z.object({ applied: z.boolean(), rejected: z.string().optional() }) });
/** Dry run only: the next result of a script wait's check, then an immediate check. */
/** Plain script waits take a result; `job-status` waits take a change to the remote job simulator (see server/remote-job-sim.ts). */
export const DRY_CHECKS = ["not_yet", "done", "failed"] as const;
export const DRY_OPS = ["free_lease", "lose_lease", "forget_submission", "finish_run", "finish_run_bad_data", "restore"] as const;
export const DevCheckRpc = defineRpc({ name: "flows.dev-check", input: z.object({ flowId: z.string(), waitId: z.string(), result: z.enum([...DRY_CHECKS, ...DRY_OPS]) }), output: z.object({ applied: z.boolean(), rejected: z.string().optional() }) });
export type ScriptView = { ok: true; name: string; path: string; content: string; sha256: string } | { ok: false; name: string; error: string };
/** The scripts a draft may wait on: every tracked script of the origin workspace's folder, plus the names given. */
export const ScriptsRpc = defineRpc({ name: "flows.scripts", input: z.object({ draftId: z.string(), names: z.array(z.string().max(80)).max(20) }), output: z.custom<{ scripts: ScriptView[]; dir?: string }>((v) => typeof v === "object" && v !== null) });
/** Deletes a draft that was never launched. */
export const DeleteDraftRpc = defineRpc({ name: "flows.delete-draft", input: z.object({ draftId: z.string() }), output: z.object({ deleted: z.boolean(), rejected: z.string().optional() }) });
/** Each seat session's in-process subagents and background tasks, by node, read from the seat timelines. Empty in dry run. */
export const ExecutionRpc = defineRpc({ name: "flows.execution", input: z.object({ flowId }), output: z.custom<ExecutionView>((v) => typeof v === "object" && v !== null) });
