import type { PaseoApi } from "@getpaseo/client";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { probeEnabled, startProbe } from "./server/probe";
import { FlowsRuntime } from "./server/runtime";
import { ActRpc, DeleteDraftRpc, DevPermissionRpc, DevTurnRpc, LaunchRpc, RequestPlanRpc, SaveProfileRpc, SnapshotRpc, WatchSub } from "./shared/rpc";

export default function contribute(server: PluginServerContext) {
  const rt = new FlowsRuntime();
  let stopProbe: (() => void) | null = null;
  const attach = (paseo: PaseoApi) => {
    rt.attach(paseo);
    if (!stopProbe && probeEnabled()) stopProbe = startProbe(paseo); // test-only, off by default
  };

  server.handle(SnapshotRpc, async (_i, { paseo }) => (attach(paseo), rt.snapshot()));
  server.handle(ActRpc, async (input, { paseo }) => (attach(paseo), rt.act(input)));
  server.handle(RequestPlanRpc, async (input, { paseo }) => (attach(paseo), rt.requestPlan(input.origin, input.goal)));
  server.handle(LaunchRpc, async (input, { paseo }) => (attach(paseo), rt.launch(input.draftId, input.plan)));
  server.handle(SaveProfileRpc, async (input, { paseo }) => (attach(paseo), rt.saveProfile(input)));
  server.handle(DevTurnRpc, async (input, { paseo }) => (attach(paseo), rt.devTurn(input.flowId, input.nodeId, input.report)));
  server.handle(DevPermissionRpc, async (input, { paseo }) => (attach(paseo), rt.devPermission(input.flowId, input.nodeId)));
  server.handle(DeleteDraftRpc, async (input, { paseo }) => (attach(paseo), rt.deleteDraft(input.draftId)));
  server.handle(WatchSub, (_i, { paseo, push }) => {
    attach(paseo);
    void push(rt.snapshot());
    const off = rt.watch((s) => void push(s));
    server.addHook("agent.permission.before", async ({ agent, request }, { paseo }) => (attach(paseo), rt.onPermission(agent, request)));
  server.addHook("agent.permission.after", async ({ agent, requestId, resolution }, { paseo }) => (attach(paseo), rt.onPermissionResolved(agent, requestId, resolution.behavior)));

  return () => { off(); };
  });

  server.addHook("terminal.create.before", async (_req, { paseo }) => attach(paseo));
  server.addHook("agent.turn.after", async ({ agent, turnId, outcome }, { paseo }) => {
    attach(paseo);
    await rt.onTurn(paseo, agent, turnId, outcome as { kind: string; error?: { message: string }; reason?: string });
  });

  server.addHook("agent.permission.before", async ({ agent, request }, { paseo }) => (attach(paseo), rt.onPermission(agent, request)));
  server.addHook("agent.permission.after", async ({ agent, requestId, resolution }, { paseo }) => (attach(paseo), rt.onPermissionResolved(agent, requestId, resolution.behavior)));

  return () => { stopProbe?.(); rt.stop(); };
}
