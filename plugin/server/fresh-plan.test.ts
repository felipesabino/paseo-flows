import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { FlowsRuntime } from "./runtime";

let rt: FlowsRuntime | undefined;
afterEach(() => rt?.stop());

it("/flow-new: no origin chat → a planner chat is created, becomes the origin, and gets the plan contract", async () => {
  const created: unknown[] = [];
  const sent: [string, string][] = [];
  const paseo = {
    providers: { listModels: async () => ({ models: [{ id: "sonnet" }, { id: "opus", isDefault: true }] }) },
    workspaces: { ref: (w: string) => ({
      agents: { create: async (input: unknown) => (created.push({ w, input }), { id: "planner-1" }) },
      refresh: async () => ({ workspaceDirectory: "/repo" }),
    }) },
    agents: { ref: (id: string) => ({ send: async (text: string) => { sent.push([id, text]); } }) },
  } as never;
  rt = new FlowsRuntime(mkdtempSync(join(tmpdir(), "flows-fresh-")));
  rt.attach(paseo);
  const { draftId } = await rt.requestPlan({ hostId: "h", workspaceId: "w" }, "Ship dark mode");
  expect(created).toMatchObject([{ w: "w", input: { config: { provider: "claude/opus" } } }]);
  expect(sent).toHaveLength(1);
  expect(sent[0][0]).toBe("planner-1");
  expect(sent[0][1]).toContain("Ship dark mode");
  expect(rt.snapshot().drafts.find((d) => d.id === draftId)?.status).toBe("requested");
});
