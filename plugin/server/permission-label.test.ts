import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TEMPLATES } from "../shared/templates";
import { describePermission } from "./paseo-adapter";
import { FlowsRuntime } from "./runtime";

type Req = Parameters<typeof describePermission>[0];
const req = (provider: string, name: string, rest: Partial<Req>) => ({ id: "r1", provider, name, kind: "tool", ...rest }) as Req;
const PROVIDER = /codex|claude|anthropic|openai|gpt|haiku|sonnet|opus/i;

describe("permission label (issue 29)", () => {
  it("a Claude and a Codex shell request look the same", () => {
    const detail = { type: "shell" as const, command: "node --test" };
    const claude = describePermission(req("claude", "Bash", { detail }));
    expect(describePermission(req("codex", "CodexBash", { detail }))).toEqual(claude);
    expect(claude).toEqual({ tool: "Shell command", summary: "node --test" });
  });

  it("file writes and MCP tools get neutral labels, whatever the provider calls them", () => {
    const write = { type: "write" as const, filePath: "/w/sum.js" };
    expect(describePermission(req("claude", "Write", { detail: write }))).toEqual({ tool: "File write", summary: "/w/sum.js" });
    const mcp = { server: "paseo", tool: "flow_report" };
    expect(describePermission(req("claude", "mcp__paseo__flow_report", { mcp }), true)).toEqual(describePermission(req("codex", "paseo.flow_report", { mcp, title: "MCP approval: paseo" }), true));
  });

  it("a blind card drops free text and hides model names in the command", () => {
    const r = describePermission(req("claude", "Bash", { detail: { type: "shell", command: "cat /private/tmp/claude-501/x.log" }, title: "Claude wants to run" }), true);
    expect(r.tool).toBe("Shell command");
    expect(r.summary).not.toMatch(PROVIDER);
  });
});

let rt: FlowsRuntime | undefined;
afterEach(() => rt?.stop());

describe("blind candidate permission card", () => {
  it("shows a neutral label and no provider in the Inbox question and the step status", async () => {
    const dir = mkdtempSync(join(tmpdir(), "flows-perm-"));
    writeFileSync(join(dir, "dry-run"), "");
    rt = new FlowsRuntime(dir);
    rt.attach({} as never);
    const { draftId } = await rt.requestPlan({ hostId: "h", workspaceId: "w", agentId: "origin" }, "Fix sumFirst");
    const { flowId } = await rt.launch(draftId, TEMPLATES["arena@v1"]({ goal: "Fix sumFirst", seed: draftId }));
    await new Promise((r) => setTimeout(r, 20));
    const f = () => rt!.snapshot().flows[flowId!];
    const codexSeat = Object.values(f().nodes).find((n) => n.spec.group === "candidates" && f().profiles[f().attempts[n.attempts[0]].profile].provider === "codex")!;
    expect(rt.devPermission(flowId!, codexSeat.spec.id).applied).toBe(true);
    const act = Object.values(f().actions).find((a) => a.permission)!;
    expect(act.question).toBe("Waiting for permission: Shell command · wc -l notes.txt");
    expect(`${act.question} ${f().nodes[codexSeat.spec.id].reason}`).not.toMatch(PROVIDER);
  });
});
