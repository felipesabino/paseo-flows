import { describe, expect, it } from "vitest";
import { preapprovedFor, seatMode } from "./modes";

describe("a seat inherits the origin chat's mode, capped at moderate", () => {
  const rows: [string, string, string, string, string][] = [
    // origin provider, origin mode, claude seat, codex seat, codex seat text
    ["claude", "auto", "auto", "auto-review", "Auto-review (from your chat: Auto mode)"],
    ["claude", "acceptEdits", "acceptEdits", "auto", "Default Permissions (from your chat: Accept edits)"],
    ["claude", "default", "default", "auto", "Default Permissions (from your chat: Always Ask)"],
    ["claude", "plan", "plan", "auto", "Default Permissions (from your chat: Plan, Codex has no planning mode)"],
    ["claude", "bypassPermissions", "auto", "auto-review", "Auto-review (from your chat: Bypass permissions, capped)"],
    ["codex", "auto-review", "auto", "auto-review", "Auto-review (from your chat: Auto-review)"],
    ["codex", "auto", "default", "auto", "Default Permissions (from your chat: Default Permissions)"],
    ["codex", "full-access", "auto", "auto-review", "Auto-review (from your chat: Full access, capped)"],
  ];
  for (const [op, om, claude, codex, text] of rows) {
    it(`${op} ${om} → claude ${claude}, codex ${codex}`, () => {
      expect(seatMode({ provider: op, modeId: om }, "claude").modeId).toBe(claude);
      expect(seatMode({ provider: `${op}/some-model`, modeId: om }, "codex")).toEqual({ modeId: codex, text });
    });
  }

  it("the capped claude row says so for a claude seat", () => {
    expect(seatMode({ provider: "claude", modeId: "bypassPermissions" }, "claude/haiku").text).toBe("Auto mode (from your chat: Bypass permissions, capped)");
  });

  it("an unknown origin mode, provider or seat provider gets the provider default and a reason", () => {
    expect(seatMode(undefined, "claude")).toEqual({ text: "provider default (your chat's mode is unknown)" });
    expect(seatMode({ provider: "claude", modeId: null }, "claude").modeId).toBeUndefined();
    expect(seatMode({ provider: "claude", modeId: "yolo" }, "claude")).toEqual({ text: "provider default (your chat's mode yolo has no mapping)" });
    expect(seatMode({ provider: "gemini", modeId: "auto" }, "claude").modeId).toBeUndefined();
    expect(seatMode({ provider: "claude", modeId: "auto" }, "gemini")).toEqual({ text: "provider default (no mapping for gemini seats)" });
  });
});

describe("pre-approved tools per profile access", () => {
  const report = [{ kind: "mcp", server: "paseo", tool: "flow_report" }, { kind: "tool", name: "flow_report" }];
  it("web research seats also get WebSearch and WebFetch", () => {
    expect(preapprovedFor("webAndOwnReports", "flow_report")).toEqual([...report, { kind: "tool", name: "WebSearch" }, { kind: "tool", name: "WebFetch" }]);
  });
  for (const access of ["isolatedWorktree", "disposableTestCopy", "reports"]) {
    it(`${access} seats get only the report tool`, () => expect(preapprovedFor(access, "flow_report")).toEqual(report));
  }
});
