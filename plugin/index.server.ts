import type { PaseoApi } from "@getpaseo/client";
import { defineAgentTool, type PluginServerContext } from "@getpaseo/plugin/server";
import { probeEnabled, startProbe } from "./server/probe";
import { FlowsRuntime } from "./server/runtime";
import { log } from "./server/log";
import { REPORT_TOOL, ReportToolInput } from "./shared/report";
import { ActRpc, AddProfileRpc, CatalogRpc, DeleteDraftRpc, DevCheckRpc, ScriptsRpc, DevPermissionRpc, DevTurnRpc, ExecutionRpc, LaunchRpc, RequestPlanRpc, SaveProfileRpc, SetProfileEnabledRpc, SnapshotRpc, StartNextFlowRpc, WatchSub } from "./shared/rpc";

export default function contribute(server: PluginServerContext) {
  const rt = new FlowsRuntime();
  let stopProbe: (() => void) | null = null;
  const attach = (paseo: PaseoApi) => {
    rt.attach(paseo);
    if (!stopProbe && probeEnabled()) stopProbe = startProbe(paseo); // test-only, off by default
  };

  server.handle(SnapshotRpc, async (_i, { paseo }) => (attach(paseo), rt.snapshot()));
  server.handle(ActRpc, async (input, { paseo }) => (attach(paseo), rt.act(input)));
  server.handle(RequestPlanRpc, async (input, { paseo }) => (attach(paseo), rt.requestPlan(input.origin, input.goal, input.template)));
  server.handle(LaunchRpc, async (input, { paseo }) => (attach(paseo), rt.launch(input.draftId, input.plan)));
  server.handle(StartNextFlowRpc, async (input, { paseo }) => (attach(paseo), rt.startNextFlow(input.fromFlowId, input.plan)));
  server.handle(CatalogRpc, async (_i, { paseo }) => (attach(paseo), rt.catalog()));
  server.handle(AddProfileRpc, async (input, { paseo }) => (attach(paseo), rt.saveProfile(input, "add")));
  server.handle(SaveProfileRpc, async (input, { paseo }) => (attach(paseo), rt.saveProfile(input, "update")));
  server.handle(SetProfileEnabledRpc, async (input, { paseo }) => (attach(paseo), rt.setProfileEnabled(input.id, input.enabled)));
  server.handle(DevTurnRpc, async (input, { paseo }) => (attach(paseo), rt.devTurn(input.flowId, input.nodeId, input.report)));
  server.handle(DevPermissionRpc, async (input, { paseo }) => (attach(paseo), rt.devPermission(input.flowId, input.nodeId)));
  server.handle(DevCheckRpc, async (input, { paseo }) => (attach(paseo), rt.devCheck(input.flowId, input.waitId, input.result)));
  server.handle(ScriptsRpc, async (input, { paseo }) => (attach(paseo), rt.scripts(input.draftId, input.names)));
  server.handle(ExecutionRpc, async (input, { paseo }) => (attach(paseo), rt.execution(input.flowId)));
  server.handle(DeleteDraftRpc, async (input, { paseo }) => (attach(paseo), rt.deleteDraft(input.draftId)));
  server.handle(WatchSub, (_i, { paseo, push }) => {
    attach(paseo);
    void push(rt.snapshot());
    const off = rt.watch((s) => void push(s));
    return () => { off(); };
  });

  server.addHook("terminal.create.before", async (_req, { paseo }) => attach(paseo));
  server.addHook("agent.turn.after", async ({ agent, turnId, outcome }, { paseo }) => {
    attach(paseo);
    await rt.onTurn(paseo, agent, turnId, outcome as { kind: string; error?: { message: string }; reason?: string });
  });

  const reportTool = defineAgentTool({
    name: REPORT_TOOL,
    title: "Report to Flows",
    description: "Report the result of this turn to Paseo Flows: done with findings, a question with options, or failed. Call once when you finish; a second call in the same turn replaces the first.",
    input: ReportToolInput,
    execute: (input, { agent, paseo }) => rt.recordToolReport(paseo, agent, input),
  });
  // Runs for every agent that opens, Felipe's own chats included: never throw, never await, touch only Flows seats.
  server.addHook("agent.open.before", async ({ request: req }) => {
    try {
      if (typeof req.metadata["flow.id"] !== "string" || !req.capabilities.tools || req.capabilities.disabledTools.includes(REPORT_TOOL)) return undefined;
      return { ...req, tools: [...req.tools, reportTool] };
    } catch (e) {
      log.error("agent.open.before failed", e);
      return undefined;
    }
  });

  server.addHook("agent.permission.before", async ({ agent, request }, { paseo }) => { attach(paseo); rt.onPermission(agent, request); });
  server.addHook("agent.permission.after", async ({ agent, requestId, resolution }, { paseo }) => (attach(paseo), rt.onPermissionResolved(agent, requestId, resolution.behavior)));

  return () => { stopProbe?.(); rt.stop(); };
}
