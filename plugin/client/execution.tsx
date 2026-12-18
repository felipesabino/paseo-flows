// What each seat started inside its session: in-process subagents and background tasks, as a one-level tree.
import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { View } from "react-native";
import type { Flow } from "../shared/domain";
import { execCounts, type ExecStatus, type ExecutionView } from "../shared/execution";
import { ExecutionRpc } from "../shared/rpc";
import { Section, T, useUi } from "./ui";

const POLL_MS = 15_000;
const STATUS_WORD: Record<ExecStatus, string> = { running: "Running", completed: "Done", failed: "Failed", canceled: "Cancelled" };

/** One query per flow, shared by every card and the Inspector. Polls only while a seat runs; a new attempt refetches. */
export function useExecution(f: Flow) {
  const get = useRpc(ExecutionRpc);
  const live = Object.values(f.nodes).some((n) => n.status === "running" || n.status === "needs_input");
  return useQuery({
    queryKey: ["flows", "execution", f.id, Object.keys(f.attempts).length],
    queryFn: () => get({ flowId: f.id }),
    refetchInterval: live ? POLL_MS : false,
  }).data;
}

/** "3 agents · 1 running", or "" when the seat started none. */
export const execBadge = (view: ExecutionView | undefined, id: string) => {
  const { total, running } = execCounts(view?.[id]);
  return total ? `${total} agent${total === 1 ? "" : "s"}${running ? ` · ${running} running` : ""}` : "";
};

export function ExecutionTree({ f, id }: { f: Flow; id: string }) {
  const { theme } = useUi();
  const c = theme.colors;
  const seats = useExecution(f)?.[id] ?? [];
  const { total } = execCounts(seats);
  if (!total) return null;
  const tone = (s: ExecStatus) => (s === "running" ? c.accent : s === "failed" ? c.statusDanger : s === "completed" ? c.statusSuccess : c.foregroundMuted);
  return (
    <Section title={`Started by this seat (${total})`}>
      {seats.filter((s) => s.items.length).map((s) => (
        <View key={s.agentId} style={{ gap: 4 }} testID={`exec-${s.agentId}`}>
          <T size="sm" bold>{`Session for attempt ${s.attempts.map((n) => `#${n}`).join(", ")}`}</T>
          {s.items.map((i) => (
            <View key={i.id} style={{ flexDirection: "row", gap: 6, paddingLeft: 12, borderLeftWidth: 1, borderLeftColor: c.border }}>
              <T size="sm" tone={tone(i.status)} style={{ width: 70 }}>{STATUS_WORD[i.status]}</T>
              <T size="sm" muted style={{ width: 110 }} lines={1}>{i.kind === "task" ? "Background task" : i.type ?? "Subagent"}</T>
              <T size="sm" style={{ flex: 1 }}>{i.title}</T>
            </View>
          ))}
        </View>
      ))}
    </Section>
  );
}
