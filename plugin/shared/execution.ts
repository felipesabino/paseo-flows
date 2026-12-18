// What a seat's session started inside itself: in-process subagents and background tasks, read from its timeline.

export type ExecStatus = "running" | "completed" | "failed" | "canceled";
export type ExecItem = { id: string; kind: "subagent" | "task"; type?: string; title: string; status: ExecStatus; at?: string };
/** One seat session (a retry is a new session; a follow-up reuses it). `attempts` lists the attempt numbers it served. */
export type SeatExecution = { agentId: string; attempts: number[]; items: ExecItem[] };
export type ExecutionView = Record<string, SeatExecution[]>; // by node id

type Entry = { timestamp?: string; item?: { type?: string; callId?: string; name?: string; status?: string; detail?: { type?: string; subAgentType?: string; description?: string; label?: string; text?: string }; metadata?: Record<string, unknown> } };

const status = (s: unknown): ExecStatus => (s === "running" || s === "failed" || s === "canceled" ? s : "completed");

/** Subagent calls and background-task notices, oldest first, one per call id (the latest entry wins). */
export function executionOf(entries: Entry[]): ExecItem[] {
  const out = new Map<string, ExecItem>();
  for (const { item: i, timestamp } of entries) {
    if (i?.type !== "tool_call" || !i.callId) continue;
    const d = i.detail;
    if (d?.type === "sub_agent") {
      out.set(i.callId, { id: i.callId, kind: "subagent", type: d.subAgentType, title: d.description || d.subAgentType || "Subagent", status: status(i.status), at: out.get(i.callId)?.at ?? timestamp });
    } else if (i.metadata?.source === "claude_task_notification") {
      const id = String(i.metadata.taskId ?? i.callId);
      out.set(id, { id, kind: "task", title: d?.label || d?.text || "Background task", status: status(i.metadata.status ?? i.status), at: out.get(id)?.at ?? timestamp });
    }
  }
  return [...out.values()];
}

export const execCounts = (seats: SeatExecution[] = []) => {
  const items = seats.flatMap((s) => s.items);
  return { total: items.length, running: items.filter((i) => i.status === "running").length };
};
