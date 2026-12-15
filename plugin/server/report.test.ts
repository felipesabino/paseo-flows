import { describe, expect, it } from "vitest";
import { parsePlan, parseReport, planContract } from "../shared/report";
import { costText } from "../shared/usage";
import { messageIdFor } from "./paseo-adapter";

const block = (tag: string, body: string) => "Some prose.\n```" + tag + "\n" + body + "\n```\n";

describe("worker report", () => {
  it("reads a done report with findings", () => {
    const r = parseReport(block("flow-report", '{"status":"done","summary":"Two buyers found.","findings":[{"id":"F-B1-1","claim":"Swiss insurers buy cadastral data","sources":["https://example.org"]}]}'));
    expect(r).toMatchObject({ ok: true, report: { status: "done", findings: [{ id: "F-B1-1", sources: ["https://example.org"] }] } });
  });
  it("an empty findings list is a valid result", () => {
    expect(parseReport(block("flow-report", '{"status":"done","summary":"No evidence found.","findings":[]}')).ok).toBe(true);
  });
  it("reads a question with options", () => {
    expect(parseReport(block("flow-report", '{"status":"question","question":"EU only?","options":["Yes","No"]}'))).toMatchObject({ ok: true, report: { status: "question", multi: false } });
  });
  it("uses the last block when there are several", () => {
    const t = block("flow-report", '{"status":"failed","reason":"draft"}') + block("flow-report", '{"status":"done","summary":"Final.","findings":[]}');
    expect(parseReport(t)).toMatchObject({ ok: true, report: { status: "done" } });
  });
  it("missing, broken or invalid reports are never done", () => {
    expect(parseReport("All done!")).toEqual({ ok: false, error: "The final message has no flow-report block." });
    expect(parseReport(block("flow-report", "{oops"))).toEqual({ ok: false, error: "The flow-report block is not valid JSON." });
    expect(parseReport(block("flow-report", '{"status":"done","findings":[]}')).ok).toBe(false);
    expect(parseReport(null).ok).toBe(false);
  });
});

describe("origin plan", () => {
  it("reads a valid plan and applies defaults", () => {
    const r = parsePlan(block("flow-plan", '{"version":1,"goal":"g","done":"d","maxActive":2,"nodes":[{"id":"B1","kind":"seat","profile":"buyer","task":"t"}]}'));
    expect(r).toMatchObject({ ok: true, plan: { launchBudget: 12, nodes: [{ needs: [], required: true }] } });
  });
  it("rejects a plan with too many active seats", () => {
    expect(parsePlan(block("flow-plan", '{"version":1,"goal":"g","done":"d","maxActive":20,"nodes":[{"id":"B1","kind":"seat","task":"t"}]}')).ok).toBe(false);
  });
});

describe("message ids", () => {
  it("are stable UUIDs per operation", () => {
    expect(messageIdFor("f1:B1#2:answer")).toBe(messageIdFor("f1:B1#2:answer"));
    expect(messageIdFor("f1:B1#2:answer")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(messageIdFor("a")).not.toBe(messageIdFor("b"));
  });
});

describe("cost label", () => {
  const u = (costUsd: number, pricedTurns: number, turns = 1) => ({ inputTokens: 10, cachedInputTokens: 0, outputTokens: 5, costUsd, turns, pricedTurns });
  it("shows the provider's $ as an equivalent, never as a charge", () => {
    expect(costText(u(0.0421, 1))).toBe("$0.042 equivalent · not a charge on a plan account");
    expect(costText(u(1.5, 1, 2))).toBe("$1.50 equivalent (1 of 2 turns priced) · not a charge on a plan account");
  });
  it("says so when the provider reports no cost", () => {
    expect(costText(u(0, 0))).toBe("Cost not reported by provider");
  });
});

describe("plan contract", () => {
  it("lists each profile with its role, access and first instruction sentence", () => {
    const text = planContract("g", [
      { id: "builder", role: "implementation", access: "isolatedWorktree" },
      { id: "designer", role: "implementation", access: "isolatedWorktree", instructions: "Use for UI steps. Then much more detail." },
    ]);
    expect(text).toContain("- builder: implementation, isolatedWorktree\n");
    expect(text).toContain("- designer: implementation, isolatedWorktree. Use for UI steps.\n");
    expect(text).not.toContain("much more detail");
  });
});
