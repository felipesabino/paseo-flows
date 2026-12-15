// Changes 5 & 6: end-of-flow decision gate template and next-flow handoff parsing & launch.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PlanSchema, type Flow, type Plan } from "../shared/domain";
import { findNextFlowPlan, nextPlanFromNode, parseNextPlan, planContract, stripPlanBlocks } from "../shared/report";
import {
  admitPlan,
  DEFAULT_DECISION_OPTIONS,
  decisionGateNode,
  hostCaps,
  isCandidateGate,
  LATEST,
  NEXT_FLOW_HANDOFF,
  TEMPLATES,
  VALIDATION_WALKTHROUGH,
} from "../shared/templates";
import { gateOptions } from "./engine/gates";
import { PROFILES } from "./engine/fixtures";
import { start } from "./engine/world";
import { FlowsRuntime } from "./runtime";

const SAMPLE_NEXT_PLAN = {
  version: 1 as const,
  goal: "Add runner metrics and alert hooks",
  done: "Metrics exported and tests pass",
  maxActive: 2,
  nodes: [
    { id: "B1", kind: "seat" as const, profile: "builder", task: "Export metrics", needs: [], required: true },
    { id: "accept", kind: "seat" as const, profile: "lead", task: "Verify metrics", needs: ["B1"], required: true },
  ],
};

const planBlock = (obj: unknown) => `\`\`\`flow-plan\n${JSON.stringify(obj)}\n\`\`\``;

describe("Change 5: end-of-flow decision gate template", () => {
  it("decision@v1 emits ordinary nodes (no new node kind), select options, and links docs/native-walkthrough.md", () => {
    const p = TEMPLATES[LATEST.decision]({ goal: "Ship decision gate", seed: "draft-dec-1" });
    expect(PlanSchema.parse(p)).toEqual(p);
    expect(p.template).toBe("decision@v1");
    expect(p.nodes.map((n) => `${n.id}:${n.kind}`)).toEqual(["work:seat", "accept:seat", "decide:gate"]);
    const decide = p.nodes.find((n) => n.id === "decide")!;
    expect(decide.select).toEqual([...DEFAULT_DECISION_OPTIONS]);
    expect(decide.task).toContain(VALIDATION_WALKTHROUGH);
    expect(decide.needs).toEqual(["accept"]);
    expect(admitPlan(p, PROFILES, hostCaps(true)).errors).toEqual([]);
  });

  it("supports custom decision options, custom walkthrough path, and multiple work seats", () => {
    const p = TEMPLATES["decision@v1"]({
      goal: "Validate release",
      seed: "draft-dec-2",
      seats: ["builder", "challenger"],
      options: ["Ship now", "Fix first"],
      walkthrough: "docs/native-walkthrough.md",
    });
    expect(p.nodes.map((n) => n.id)).toEqual(["W1", "W2", "accept", "decide"]);
    expect(p.nodes.find((n) => n.id === "accept")!.needs).toEqual(["W1", "W2"]);
    expect(p.nodes.find((n) => n.id === "decide")!.select).toEqual(["Ship now", "Fix first"]);
    expect(admitPlan(p, PROFILES, hostCaps(true)).errors).toEqual([]);
  });

  it("admitPlan rejects empty or duplicate decision options and non-gate select", () => {
    const p = TEMPLATES["decision@v1"]({ goal: "g", seed: "s", options: ["Ship", "Ship"] });
    expect(admitPlan(p, PROFILES, hostCaps(true)).errors).toContain('Gate "decide" has duplicate decision options.');

    const emptyOpt = TEMPLATES["decision@v1"]({ goal: "g", seed: "s", options: ["Ship", "   "] });
    expect(admitPlan(emptyOpt, PROFILES, hostCaps(true)).errors).toContain('Gate "decide" has an empty decision option.');

    const badKind: Plan = {
      ...p,
      nodes: p.nodes.map((n) => (n.id === "accept" ? { ...n, select: ["Ship"] } : n.id === "decide" ? { ...n, select: ["Ship", "Defer"] } : n)),
    };
    expect(admitPlan(badKind, PROFILES, hostCaps(true)).errors).toContain('"accept" selects options but is not a gate.');
  });

  it("uses gateOptions and schedule to open the decision gate, record chosen option, or decline on Reject", async () => {
    const p = TEMPLATES["decision@v1"]({ goal: "Ship changes 5 & 6", seed: "draft-dec-3" });
    const w = await start(p);
    // Complete work -> accept -> decide opens
    w.ev({
      type: "turn.completed", key: "t-work", agentId: w.agentOf("work"), turnId: "t1", outcome: "completed",
      artifact: { uri: "flows://f1/work/1", digest: "sha256:work", rev: 1 }, predicateMet: true, summary: "Work done.", findings: [],
    });
    await w.runner.drain();
    w.ev({
      type: "turn.completed", key: "t-accept", agentId: w.agentOf("accept"), turnId: "t1", outcome: "completed",
      artifact: { uri: "flows://f1/accept/1", digest: "sha256:accept", rev: 1 }, predicateMet: true, summary: "Acceptance done.", findings: [],
    });
    await w.runner.drain();

    const gate = w.node("decide");
    expect(isCandidateGate(w.flow().nodes, gate.spec)).toBe(false);
    expect(gate.status).toBe("needs_input");
    expect(gateOptions(w.flow(), gate)).toEqual([...DEFAULT_DECISION_OPTIONS, "Reject"]);

    const act = Object.values(w.flow().actions).find((a) => a.nodeId === "decide" && a.status === "open")!;
    expect(act.question).toContain(VALIDATION_WALKTHROUGH);
    expect(act.options).toEqual([...DEFAULT_DECISION_OPTIONS, "Reject"]);

    // Reject an unlisted choice
    const bad = w.ev({ type: "action.answered", key: "bad-choice", actionId: act.id, version: act.version, choice: "Approve", text: "" });
    expect(bad.rejected).toMatch(/Pick one of Accept and ship, Request rework, Defer, or Reject\./);

    // Choose a valid option
    const ok = w.ev({ type: "action.answered", key: "good-choice", actionId: act.id, version: act.version, choice: "Accept and ship", text: "Walkthrough passed" });
    expect(ok.rejected).toBeUndefined();
    expect(w.node("decide")).toMatchObject({ status: "done", selected: "Accept and ship", reason: "You picked Accept and ship." });
    expect(w.flow().state).toBe("done");
  });

  it("declining a decision gate with Reject marks it failed with a declined message (not No winner)", async () => {
    const p = TEMPLATES["decision@v1"]({ goal: "Ship changes 5 & 6", seed: "draft-dec-4" });
    const w = await start(p);
    w.ev({ type: "turn.completed", key: "tw", agentId: w.agentOf("work"), turnId: "t1", outcome: "completed", artifact: { uri: "flows://f1/work/1", digest: "sha256:w", rev: 1 }, predicateMet: true, summary: "Done", findings: [] });
    await w.runner.drain();
    w.ev({ type: "turn.completed", key: "ta", agentId: w.agentOf("accept"), turnId: "t1", outcome: "completed", artifact: { uri: "flows://f1/accept/1", digest: "sha256:a", rev: 1 }, predicateMet: true, summary: "Done", findings: [] });
    await w.runner.drain();
    const act = Object.values(w.flow().actions).find((a) => a.nodeId === "decide" && a.status === "open")!;
    w.ev({ type: "action.answered", key: "rej", actionId: act.id, version: act.version, choice: "Reject", text: "Needs rework" });
    expect(w.node("decide").status).toBe("failed");
    expect(w.node("decide").reason).toBe("You declined the gate: Needs rework");
  });

  it("a downstream seat after a decision gate launches cleanly without treating the decision string as a candidate node id", async () => {
    const p: Plan = {
      version: 1,
      goal: "Test downstream seat after decision gate",
      done: "Done",
      maxActive: 2,
      launchBudget: 12,
      pingBudget: 2,
      nodes: [
        { id: "work", kind: "seat", profile: "builder", task: "Do work", needs: [], required: true },
        decisionGateNode({ needs: ["work"], options: ["Ship", "Hold"] }),
        { id: "after", kind: "seat", profile: "lead", task: "Follow up", needs: ["decide"], required: true },
      ],
    };
    const w = await start(p);
    w.ev({ type: "turn.completed", key: "tw", agentId: w.agentOf("work"), turnId: "t1", outcome: "completed", artifact: { uri: "flows://f1/work/1", digest: "sha256:w", rev: 1 }, predicateMet: true, summary: "Done", findings: [] });
    await w.runner.drain();
    const act = Object.values(w.flow().actions).find((a) => a.nodeId === "decide" && a.status === "open")!;
    w.ev({ type: "action.answered", key: "ok", actionId: act.id, version: act.version, choice: "Ship", text: "" });
    await w.runner.drain();
    expect(w.node("after").status).toBe("running");
  });
});

describe("Change 6: next-flow handoff templates, parsing and launch", () => {
  const dirs: string[] = [];
  const runtimes: FlowsRuntime[] = [];
  afterEach(() => {
    for (const rt of runtimes.splice(0)) rt.stop();
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it("acceptance/final seat task texts in all templates and planContract ask for a next flow-plan draft for different-goal follow-up work", () => {
    const arena = TEMPLATES["arena@v1"]({ goal: "g", seed: "s1" });
    const interrogate = TEMPLATES["interrogate@v1"]({ goal: "g", seed: "s2" });
    const decision = TEMPLATES["decision@v1"]({ goal: "g", seed: "s3" });

    expect(arena.nodes.find((n) => n.id === "verify")!.task).toContain(NEXT_FLOW_HANDOFF);
    expect(interrogate.nodes.find((n) => n.id === "repro")!.task).toContain(NEXT_FLOW_HANDOFF);
    expect(decision.nodes.find((n) => n.id === "accept")!.task).toContain(NEXT_FLOW_HANDOFF);
    expect(planContract("g", [{ id: "lead", role: "synthesis", access: "reports" }])).toContain(NEXT_FLOW_HANDOFF);
  });

  it("parseNextPlan returns null without a block, parses a valid block, and reports errors on invalid blocks", () => {
    expect(parseNextPlan("All done, no follow-up needed.")).toBeNull();
    expect(parseNextPlan(null)).toBeNull();

    const ok = parseNextPlan(`Acceptance complete.\n\n${planBlock(SAMPLE_NEXT_PLAN)}`);
    expect(ok).toMatchObject({ ok: true, plan: { goal: SAMPLE_NEXT_PLAN.goal, maxActive: 2 } });

    const badJson = parseNextPlan("```flow-plan\n{not json\n```");
    expect(badJson).toEqual({ ok: false, error: "The flow-plan block is not valid JSON." });

    const badSchema = parseNextPlan(planBlock({ ...SAMPLE_NEXT_PLAN, maxActive: 99 }));
    expect(badSchema).toMatchObject({ ok: false });
  });

  it("stripPlanBlocks removes fenced flow-plan blocks while keeping prose", () => {
    const text = `All checks passed.\n\n${planBlock(SAMPLE_NEXT_PLAN)}\n`;
    expect(stripPlanBlocks(text)).toBe("All checks passed.");
  });

  it("nextPlanFromNode extracts from summary or findings, and findNextFlowPlan prefers the latest done seat", () => {
    expect(nextPlanFromNode({ summary: "No draft." })).toEqual({ status: "none" });
    expect(nextPlanFromNode({ summary: `Done.\n${planBlock(SAMPLE_NEXT_PLAN)}` })).toMatchObject({
      status: "valid",
      source: "summary",
      plan: { goal: SAMPLE_NEXT_PLAN.goal },
    });
    expect(nextPlanFromNode({
      summary: "Done.",
      findings: [{ id: "F-1", claim: `Next step:\n${planBlock(SAMPLE_NEXT_PLAN)}`, sources: [] }],
    })).toMatchObject({
      status: "valid",
      source: "finding",
      findingId: "F-1",
      plan: { goal: SAMPLE_NEXT_PLAN.goal },
    });
    expect(nextPlanFromNode({ summary: "```flow-plan\n{\"version\":2}\n```" })).toMatchObject({ status: "invalid", source: "summary" });

    const fakeFlow = {
      order: ["work", "accept", "decide"],
      nodes: {
        work: { spec: { id: "work", kind: "seat" }, status: "done", summary: planBlock({ ...SAMPLE_NEXT_PLAN, goal: "Earlier draft" }) },
        accept: { spec: { id: "accept", kind: "seat" }, status: "done", summary: planBlock(SAMPLE_NEXT_PLAN) },
        decide: { spec: { id: "decide", kind: "gate" }, status: "needs_input" },
      },
    } as unknown as Flow;
    expect(findNextFlowPlan(fakeFlow)).toMatchObject({ nodeId: "accept", plan: { goal: SAMPLE_NEXT_PLAN.goal } });
  });

  it("FlowsRuntime.startNextFlow starts the drafted plan in a new flow inheriting the parent origin, and refuses invalid plans cleanly", async () => {
    const dir = mkdtempSync(join(tmpdir(), "flows-next-"));
    dirs.push(dir);
    writeFileSync(join(dir, "dry-run"), "");
    const rt = new FlowsRuntime(dir);
    runtimes.push(rt);
    rt.attach({} as never);

    const { draftId } = await rt.requestPlan({ hostId: "h1", workspaceId: "ws1", agentId: "origin-1" }, "Parent goal");
    const parentPlan = TEMPLATES["decision@v1"]({ goal: "Parent goal", seed: draftId });
    const launched = await rt.launch(draftId, parentPlan);
    expect(launched.flowId).toBeTruthy();

    // Start next flow from parent
    const nextRes = await rt.startNextFlow(launched.flowId!, PlanSchema.parse(SAMPLE_NEXT_PLAN));
    expect(nextRes.rejected).toBeUndefined();
    expect(nextRes.flowId).toBeTruthy();
    expect(nextRes.flowId).not.toBe(launched.flowId);

    const nextFlow = rt.store.state.flows[nextRes.flowId!];
    expect(nextFlow.plan.goal).toBe(SAMPLE_NEXT_PLAN.goal);
    expect(nextFlow.origin).toEqual(rt.store.state.flows[launched.flowId!].origin);
    expect(nextFlow.state).toBe("running");

    // Refuses unknown parent flow
    expect(await rt.startNextFlow("flow-missing", PlanSchema.parse(SAMPLE_NEXT_PLAN))).toEqual({ rejected: "Unknown flow flow-missing." });

    // Refuses plan with unknown profile and leaves no stray unlaunched draft behind
    const draftsBefore = rt.store.drafts().length;
    const badRes = await rt.startNextFlow(launched.flowId!, PlanSchema.parse({
      ...SAMPLE_NEXT_PLAN,
      nodes: [{ id: "B1", kind: "seat", profile: "ghost-profile", task: "t", needs: [], required: true }],
    }));
    expect(badRes.rejected).toMatch(/ghost-profile/);
    expect(rt.store.drafts().length).toBe(draftsBefore);
  });
});
