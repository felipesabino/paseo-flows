import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { FlowsScreen } from "./client/flows-screen";
import { RequestPlanRpc } from "./shared/rpc";

function FlowsItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return <SidebarRow icon="Workflow" active={currentScreen?.screenId === "flows"} onPress={() => openScreen({ screenId: "flows" })} />;
}

export default function contribute(client: PluginClientContext) {
  const off = [
    client.addScreen({ id: "flows", title: "Flows", Component: FlowsScreen }),
    client.addSidebarHeaderItem({ id: "flows", title: "Flows", Component: FlowsItem }),
    client.addSlashCommand({
      name: "flow",
      description: "Ask this chat to propose a Flows plan",
      argumentHint: "[goal]",
      context: "agent",
      onSubmit: async ({ agent, workspace, args, rpc, openScreen }) => {
        const { draftId } = await rpc(RequestPlanRpc, { origin: { hostId: agent.hostId, workspaceId: workspace.id, agentId: agent.id }, goal: args.trim() || "Plan the work discussed in this chat" });
        openScreen({ screenId: "flows", params: { draftId } });
      },
    }),
  ];
  return () => off.forEach((f) => f());
}
