import { describe, expect, it } from "vitest";
import { execCounts, executionOf } from "./execution";

// Shapes copied from a live seat timeline (paseo logs --json), 2026-12-18.
const sub = (callId: string, status: string, description = "Verify figures on Pappers") =>
  ({ timestamp: `t-${callId}-${status}`, item: { type: "tool_call", callId, name: "Agent", status, detail: { type: "sub_agent", subAgentType: "web-fetch", description, log: "", actions: [] } } });
const task = (taskId: string, status: string) =>
  ({ timestamp: `t-${taskId}-${status}`, item: { type: "tool_call", callId: `task_notification_${taskId}_${status}`, name: "task_notification", status: "completed", detail: { type: "plain_text", label: "Yearly count on box" }, metadata: { synthetic: true, source: "claude_task_notification", taskId, status } } });

describe("executionOf", () => {
  it("keeps subagents and background tasks, one per call, with the latest status and the first time", () => {
    const items = executionOf([
      sub("a", "running"),
      { item: { type: "tool_call", callId: "b", name: "Bash", status: "completed", detail: { type: "shell" } } },
      { item: { type: "assistant_message" } },
      task("x", "running"),
      sub("a", "completed"),
      task("x", "failed"),
    ]);
    expect(items).toEqual([
      { id: "a", kind: "subagent", type: "web-fetch", title: "Verify figures on Pappers", status: "completed", at: "t-a-running" },
      { id: "x", kind: "task", title: "Yearly count on box", status: "failed", at: "t-x-running" },
    ]);
  });

  it("counts items and running ones across sessions", () => {
    const items = executionOf([sub("a", "running"), sub("b", "completed")]);
    expect(execCounts([{ agentId: "s1", attempts: [1], items }, { agentId: "s2", attempts: [2], items: [] }])).toEqual({ total: 2, running: 1 });
    expect(execCounts(undefined)).toEqual({ total: 0, running: 0 });
  });
});
