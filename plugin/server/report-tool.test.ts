import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FlowsRuntime } from "./runtime";

/** A fake SDK: one active turn per agent and a timeline whose last assistant message is `text`. */
function fakePaseo(turn: { id: string | null }, text: Record<string, string> = {}) {
  return {
    agents: {
      ref: (id: string) => ({
        refresh: async () => ({ agent: { activeTurn: turn.id ? { turnId: turn.id } : null, lastUsage: null } }),
        timeline: { refetch: async () => ({ entries: [{ item: { type: "user_message" } }, { item: { type: "assistant_message", text: text[id] ?? "No block." } }] }) },
      }),
    },
  } as never;
}

const done = (summary: string) => ({ status: "done", summary, findings: [{ id: "F-1", claim: "A claim.", sources: [] }] });
let rt: FlowsRuntime | undefined;
afterEach(() => rt?.stop());

async function running(turn: { id: string | null }, text?: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "flows-rt-"));
  writeFileSync(join(dir, "dry-run"), "");
  rt = new FlowsRuntime(dir);
  const paseo = fakePaseo(turn, text);
  rt.attach(paseo);
  const { draftId } = await rt.requestPlan({ hostId: "h", workspaceId: "w", agentId: "origin" }, "Goal");
  const plan = rt.snapshot().drafts.find((d) => d.id === draftId)!.plan!;
  const { flowId } = await rt.launch(draftId, plan);
  await new Promise((r) => setTimeout(r, 20)); // the dry adapter launches on the next drain
  const f = () => rt!.snapshot().flows[flowId!];
  const agentOf = (n: string) => f().attempts[f().nodes[n].attempts.at(-1)!].agentId!;
  const seat = (n: string) => ({ id: agentOf(n), metadata: { "flow.id": flowId! } });
  return { paseo, f, seat, flowId: flowId! };
}

describe("flow_report tool", () => {
  it("a tool report completes the turn without any flow-report block", async () => {
    const { paseo, f, seat } = await running({ id: "t1" });
    const r = await rt!.recordToolReport(paseo, seat("B1"), done("Via the tool."));
    expect(r.isError).toBeFalsy();
    await rt!.onTurn(paseo, seat("B1"), "t1", { kind: "completed" });
    expect(f().nodes.B1).toMatchObject({ status: "done", summary: "Via the tool.", findings: [{ id: "F-1" }] });
    expect(f().attempts[f().nodes.B1.attempts[0]].reportVia).toBe("tool");
  });

  it("a repeated call in the same turn replaces the report; the turn is recorded once", async () => {
    const { paseo, f, seat } = await running({ id: "t1" });
    await rt!.recordToolReport(paseo, seat("B1"), done("First draft."));
    await rt!.recordToolReport(paseo, seat("B1"), done("Final."));
    await rt!.onTurn(paseo, seat("B1"), "t1", { kind: "completed" });
    await rt!.onTurn(paseo, seat("B1"), "t1", { kind: "completed" }); // the hook fired twice
    expect(f().nodes.B1).toMatchObject({ status: "done", summary: "Final.", outputRev: 1 });
  });

  it("without a tool call the fenced block is the fallback", async () => {
    const block = "```flow-report\n" + JSON.stringify(done("Via the block.")) + "\n```";
    const { paseo, f, seat } = await running({ id: "t1" }, {});
    type Fake = { agents: { ref: (id: string) => unknown } };
    (paseo as Fake).agents.ref = (fakePaseo({ id: "t1" }, { [seat("B1").id]: block }) as Fake).agents.ref;
    await rt!.onTurn(paseo, seat("B1"), "t1", { kind: "completed" });
    expect(f().nodes.B1).toMatchObject({ status: "done", summary: "Via the block." });
    expect(f().attempts[f().nodes.B1.attempts[0]].reportVia).toBe("block");
  });

  it("a report from an earlier turn is not used for a later one", async () => {
    const turn = { id: "t1" as string | null };
    const { paseo, f, seat } = await running(turn);
    await rt!.recordToolReport(paseo, seat("B1"), done("Old turn."));
    await rt!.onTurn(paseo, seat("B1"), "t2", { kind: "completed" });
    expect(f().nodes.B1.status).toBe("failed"); // no block in the timeline either: never treated as done
  });

  it("a question through the tool opens an Inbox action", async () => {
    const { paseo, f, seat } = await running({ id: "t1" });
    await rt!.recordToolReport(paseo, seat("B2"), { status: "question", question: "EU only?", options: ["Yes", "No"] });
    await rt!.onTurn(paseo, seat("B2"), "t1", { kind: "completed" });
    expect(f().nodes.B2.status).toBe("needs_input");
    expect(Object.values(f().actions).find((a) => a.nodeId === "B2")).toMatchObject({ question: "EU only?", options: ["Yes", "No"], status: "open" });
  });

  it("refuses an invalid report, an agent outside Flows, and a call with no active turn", async () => {
    const turn = { id: "t1" as string | null };
    const { paseo, seat } = await running(turn);
    expect((await rt!.recordToolReport(paseo, seat("B1"), { status: "done", findings: [] })).isError).toBe(true);
    expect((await rt!.recordToolReport(paseo, { id: "stranger", metadata: {} }, done("x"))).isError).toBe(true);
    turn.id = null;
    expect((await rt!.recordToolReport(paseo, seat("B1"), done("x"))).text).toMatch(/flow-report block/);
  });
});
