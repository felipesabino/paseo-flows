import { describe, expect, it } from "vitest";
import type { EngineEvent, PlanInput } from "../../shared/domain";
import { created, FakeRemote, PIPELINE, plan, PROFILES, RESEARCH } from "./fixtures";
import { checkPlan } from "./plan";
import { Runner } from "./runner";
import { start, world } from "./world";
import { readyToMerge } from "../../shared/delivery";

describe("plan validation", () => {
  it("rejects a cycle, a missing dependency and a missing profile, with the step named", () => {
    const bad = (nodes: PlanInput["nodes"]) => checkPlan(plan({ ...RESEARCH, nodes }), PROFILES);
    expect(bad([{ id: "a", kind: "seat", profile: "buyer", task: "x", needs: ["b"] }, { id: "b", kind: "seat", profile: "buyer", task: "y", needs: ["a"] }])).toEqual({ ok: false, errors: ["The plan has a cycle through: a, b."] });
    expect(bad([{ id: "a", kind: "seat", profile: "buyer", task: "x", needs: ["ghost"] }])).toMatchObject({ ok: false, errors: [expect.stringContaining('needs "ghost"')] });
    expect(bad([{ id: "a", kind: "seat", profile: "nobody", task: "x" }])).toMatchObject({ ok: false, errors: [expect.stringContaining('profile "nobody"')] });
  });

  it("does not create a flow from an invalid plan", () => {
    const w = world();
    const r = w.runner.ingest(created("f1", { ...RESEARCH, nodes: [{ id: "a", kind: "seat", profile: "nobody", task: "x" }] }));
    expect(r.rejected).toMatch(/does not exist/);
    expect(w.store.state.flows.f1).toBeUndefined();
  });

  it("a seat's brief names its own done criterion apart from the whole flow's", async () => {
    const w = await start({ ...RESEARCH, nodes: [{ id: "a", kind: "seat", profile: "buyer", task: "x", done: "Three buyers named" }, { id: "b", kind: "seat", profile: "buyer", task: "y" }] });
    const brief = (id: string) => w.store.outbox("done").map((x) => x.cmd).flatMap((c) => (c.kind === "launch" && c.attemptId === `${id}#1` ? [c.brief] : []))[0];
    expect(brief("a")).toContain("Your step is done when: Three buyers named");
    expect(brief("a")).toContain(`The whole flow is done when: ${RESEARCH.done}`);
    expect(brief("b")).not.toMatch(/Your step is done when|^Done when/m);
  });

  it("warns when a seat has no structured check", () => {
    const check = checkPlan(plan(RESEARCH), PROFILES);
    expect(check.ok).toBe(true);
    if (check.ok) {
      expect(check.warnings.length).toBeGreaterThan(0);
      expect(check.warnings.some((w) => w.includes("B1") && w.includes("no done criterion or structured check"))).toBe(true);
    }
  });

  it("no warning when a seat has a check", () => {
    const p: PlanInput = { ...RESEARCH, nodes: RESEARCH.nodes.map((n) => n.kind === "seat" ? { ...n, done: "done text", check: { deliverable: "report.md", verify: "file exists" } } : n) };
    const check = checkPlan(plan(p), PROFILES);
    expect(check.ok).toBe(true);
    if (check.ok) expect(check.warnings.filter((w) => w.includes("no structured check"))).toEqual([]);
  });

  it("fork edges are history only and never block scheduling", async () => {
    const w = await start({ ...RESEARCH, maxActive: 4, nodes: [...RESEARCH.nodes, { id: "B2a", kind: "seat", profile: "analyst", task: "Narrow B2", forkOf: "B2" }] });
    expect(w.node("B2a").status).toBe("running");
  });
});

describe("scheduling", () => {
  it("never runs more seats than maxActive and fills a slot when one frees", async () => {
    const w = await start();
    expect(["B1", "B2", "B3"].map((n) => w.node(n).status)).toEqual(["running", "running", "ready"]);
    expect(w.remote.launches).toBe(2);
    w.finish("B1");
    await w.runner.drain();
    expect(w.node("B3").status).toBe("running");
    expect(w.remote.launches).toBe(3);
  });

  it("a join settles without a model slot and starts its successor", async () => {
    const w = await start();
    w.finish("B1"); await w.runner.drain();
    w.finish("B2"); w.finish("B3"); await w.runner.drain();
    expect(w.node("join").status).toBe("done");
    expect(w.node("synth").status).toBe("running");
  });

  it("stops launching when the launch budget is used and says why", async () => {
    const w = await start({ ...RESEARCH, launchBudget: 2 });
    w.finish("B1"); await w.runner.drain();
    expect(w.node("B3").status).toBe("ready");
    expect(w.node("B3").reason).toBe("Launch budget used (2).");
    expect(w.remote.launches).toBe(2);
  });

  it("a failed required seat blocks the join and names the way out", async () => {
    const w = await start();
    w.ev({ type: "turn.completed", key: "turn:x", agentId: w.agentOf("B1"), turnId: "t1", outcome: "failed", error: "rate limited" });
    w.finish("B2"); await w.runner.drain(); w.finish("B3"); await w.runner.drain();
    expect(w.node("join").status).toBe("blocked");
    expect(w.node("join").reason).toMatch(/required step before join failed/);
  });

  it("an optional failed seat does not block the join", async () => {
    const w = await start({ ...RESEARCH, nodes: RESEARCH.nodes.map((n) => (n.id === "B1" ? { ...n, required: false } : n)) });
    w.ev({ type: "turn.completed", key: "turn:x", agentId: w.agentOf("B1"), turnId: "t1", outcome: "failed", error: "rate limited" });
    w.finish("B2"); await w.runner.drain(); w.finish("B3"); await w.runner.drain();
    expect(w.node("join").status).toBe("done");
  });

  it("a turn that ends without its artifact is not done", async () => {
    const w = await start();
    w.ev({ type: "turn.completed", key: "turn:y", agentId: w.agentOf("B1"), turnId: "t1", outcome: "completed" });
    expect(w.node("B1").status).toBe("failed");
    expect(w.node("B1").reason).toMatch(/without the required artifact/);
  });

  it("a turn with an uncommitted artifact fails the seat", async () => {
    const w = await start();
    w.ev({ type: "turn.completed", key: `turn:${w.agentOf("B1")}:t1`, agentId: w.agentOf("B1"), turnId: "t1", outcome: "completed", artifact: { uri: "report://B1", digest: "d1", rev: 1 }, predicateMet: true, repo: { committed: false, clean: true, detail: "No committed changes on branch flows/f1/B1#1." } });
    expect(w.node("B1").status).toBe("failed");
    expect(w.node("B1").reason).toMatch(/committed/i);
  });

  it("a turn with a dirty tree fails the seat", async () => {
    const w = await start();
    w.ev({ type: "turn.completed", key: `turn:${w.agentOf("B1")}:t1`, agentId: w.agentOf("B1"), turnId: "t1", outcome: "completed", artifact: { uri: "report://B1", digest: "d1", rev: 1 }, predicateMet: true, repo: { committed: true, clean: false, detail: "Uncommitted changes on branch flows/f1/B1#1: src/dirty.ts" } });
    expect(w.node("B1").status).toBe("failed");
    expect(w.node("B1").reason).toMatch(/uncommitted/i);
  });

  it("a turn without repo facts is accepted (backward compat)", async () => {
    const w = await start();
    w.finish("B1");
    expect(w.node("B1").status).toBe("done");
  });
});

describe("questions and replies", () => {
  it("a question releases the slot; the answer goes to the same session", async () => {
    const w = await start();
    const agent = w.agentOf("B2");
    w.ev({ type: "turn.asked", key: "ask1", agentId: agent, turnId: "t1", question: "Include Swiss buyers?", options: ["Yes", "No"], multi: false });
    await w.runner.drain();
    expect(w.node("B2").status).toBe("needs_input");
    expect(w.node("B3").status).toBe("running"); // took the released slot
    w.finish("B1"); await w.runner.drain();
    const r = w.ev({ type: "action.answered", key: "ans1", actionId: "B2-q1", version: 1, text: "Yes" });
    expect(r.applied).toBe(true);
    await w.runner.drain();
    expect(w.remote.sends).toEqual([{ opKey: "f1:B2-q1:v1:answer", agentId: agent, text: "Yes" }]);
    expect(w.node("B2").attempts).toEqual(["B2#1", "B2#2"]);
    expect(w.flow().attempts["B2#2"]).toMatchObject({ via: "send", agentId: agent });
    expect(w.remote.launches).toBe(3); // no new session for the answer
    expect(w.node("B2").status).toBe("running");
  });

  it("concurrent answers: the second reply to the same request is rejected", async () => {
    const w = await start();
    w.ev({ type: "turn.asked", key: "ask1", agentId: w.agentOf("B1"), turnId: "t1", question: "Scope?", options: [], multi: false });
    expect(w.ev({ type: "action.answered", key: "ansA", actionId: "B1-q1", version: 1, text: "EU only" }).applied).toBe(true);
    expect(w.ev({ type: "action.answered", key: "ansB", actionId: "B1-q1", version: 1, text: "Worldwide" }).rejected).toMatch(/outdated/);
  });

  it("a reply to a superseded request is rejected and names the newer request", async () => {
    const w = await start();
    const agent = w.agentOf("B1");
    w.ev({ type: "turn.asked", key: "ask1", agentId: agent, turnId: "t1", question: "Scope?", options: [], multi: false });
    await w.runner.drain(); w.finish("B2"); await w.runner.drain();
    w.ev({ type: "node.followup", key: "fu", nodeId: "B1", text: "A new source arrived" }); await w.runner.drain();
    w.ev({ type: "turn.asked", key: "ask2", agentId: agent, turnId: "t2", question: "Scope, given the new source?", options: [], multi: false });
    expect(w.ev({ type: "action.answered", key: "ans", actionId: "B1-q1", version: 1, text: "EU" }).rejected).toBe("This reply is outdated. The current request is B1-q2 (version 2).");
  });
});

describe("duplicate events", () => {
  it("the same event key applies once", async () => {
    const w = await start();
    w.finish("B1");
    expect(w.finish("B1").duplicate).toBe(true);
    expect(w.node("B1").outputRev).toBe(1);
  });

  it("a replayed completion for a finished step changes nothing", async () => {
    const w = await start();
    w.finish("B1", 1, "t1");
    const r = w.finish("B1", 1, "t1-replayed");
    expect(r.rejected).toMatch(/which is done/);
  });
});

describe("pause and cancel", () => {
  it("pause holds launches that have not started; resume sends them", async () => {
    const w = world();
    w.runner.ingest(created("f1", RESEARCH));
    w.ev({ type: "flow.paused", key: "p1" });
    await w.runner.drain();
    expect(w.remote.raw.launch).toBe(0);
    expect(["B1", "B2"].map((n) => w.node(n).status)).toEqual(["launching", "launching"]);
    w.ev({ type: "flow.resumed", key: "r1" }); await w.runner.drain();
    expect(w.remote.raw.launch).toBe(2);
    expect(["B1", "B2"].map((n) => w.node(n).status)).toEqual(["running", "running"]);
  });

  it("cancel before dispatch drops queued launches: no unmanaged sessions", async () => {
    const w = world();
    w.runner.ingest(created("f1", RESEARCH));
    w.ev({ type: "flow.cancelled", key: "c0" });
    await w.runner.drain();
    expect(w.remote.raw.launch).toBe(0);
    expect(w.store.outbox("dropped").length).toBe(2);
  });

  it("monitoring continues while paused", async () => {
    const w = await start(PIPELINE);
    w.ev({ type: "flow.paused", key: "p1" });
    w.clock.advance(2); w.runner.tick(); await w.runner.drain();
    expect(w.remote.checks.length).toBe(2);
  });

  it("cancel stops local scheduling and monitoring; remote work is not touched", async () => {
    const w = await start(PIPELINE);
    w.ev({ type: "flow.cancelled", key: "c1" });
    w.clock.advance(10); w.runner.tick(); await w.runner.drain();
    expect(w.node("watch").status).toBe("cancelled");
    expect(w.node("watch").reason).toMatch(/needs its own cancellation/);
    expect(w.remote.checks.length).toBe(1);
  });
});

describe("waits", () => {
  it("checks every 2 min with no model slot, and an external success finishes the step", async () => {
    const w = await start(PIPELINE);
    expect(w.node("watch").status).toBe("waiting");
    expect(w.remote.checks.length).toBe(1);
    w.clock.advance(1); w.runner.tick(); await w.runner.drain();
    expect(w.remote.checks.length).toBe(1);
    w.remote.script.push({ ok: true, remote: "succeeded" });
    w.clock.advance(1); w.runner.tick(); await w.runner.drain();
    expect(w.node("watch").status).toBe("done");
  });

  it("lost telemetry is unknown, never success, with backoff capped at 16 min", async () => {
    const w = await start(PIPELINE);
    const gaps: number[] = [];
    for (let i = 0; i < 5; i++) {
      w.remote.faults.set("check", "ambiguous-lost");
      const wt = w.flow().waits["watch-wait"];
      w.clock.t = Math.ceil(wt.nextCheckAt); w.runner.tick(); await w.runner.drain();
      gaps.push(w.flow().waits["watch-wait"].backoff);
      expect(w.node("watch").status).toBe("unknown");
    }
    expect(gaps).toEqual([4, 8, 16, 16, 16]);
    expect(w.node("watch").reason).toMatch(/Unknown is not success/);
  });

  it("checks that succeed with unchanged progress for 30 min warn of a stall", async () => {
    const w = await start(PIPELINE);
    for (let t = 2; t <= 32; t += 2) { w.remote.script.push({ ok: true, remote: "running", progress: 40 }); w.clock.t = t; w.runner.tick(); await w.runner.drain(); }
    expect(w.node("watch").reason).toMatch(/No progress for 30 min/);
  });

  it("a competing lock holder keeps the step waiting and is named", async () => {
    const w = await start(PIPELINE);
    w.remote.script.push({ ok: true, remote: "running", lease: { holder: "hotfix-backfill #4830", mine: false } });
    w.clock.advance(2); w.runner.tick(); await w.runner.drain();
    expect(w.node("watch").reason).toMatch(/Lock held by hotfix-backfill #4830/);
  });

  it("the release gate needs your approval; a decline fails it", async () => {
    const w = await start(PIPELINE);
    w.finish("build"); await w.runner.drain(); w.finish("review"); await w.runner.drain();
    w.remote.script.push({ ok: true, remote: "succeeded" }); w.clock.advance(2); w.runner.tick(); await w.runner.drain();
    expect(w.node("release").status).toBe("needs_input");
    w.ev({ type: "action.answered", key: "a", actionId: "release-q1", version: 1, choice: "Approve", text: "" });
    expect(w.node("release").status).toBe("done");
    expect(w.node("deploy").status).toBe("waiting");
  });
});

describe("auto-delivery", () => {
  const autoMerge = (w: ReturnType<typeof start extends (...a: any[]) => Promise<infer R> ? () => R : never>) =>
    Object.values(w.flow().merges).find((m) => m.id.startsWith("m-auto-"));
  const deliverCmd = (w: ReturnType<typeof start extends (...a: any[]) => Promise<infer R> ? () => R : never>) =>
    w.store.outbox("pending", "done", "dispatching").find((r) => r.cmd.kind === "deliver")?.cmd;

  it("delivery happens automatically when a seat finishes, with no user event", async () => {
    const w = await start();
    w.finish("B1"); await w.runner.drain();
    const m = autoMerge(w)!;
    expect(m).toBeDefined();
    expect(m.status).toBe("delivered");
    expect(m.basis).toEqual({ B1: 1 });
    expect(Object.values(m.decisions).every((d) => d === "accept")).toBe(true);
  });

  it("a newer revision stales a prior auto-delivery and triggers a new one", async () => {
    const w = await start();
    w.finish("B1"); w.finish("B2"); await w.runner.drain();
    const first = autoMerge(w)!;
    expect(first.status).toBe("delivered");
    w.ev({ type: "node.followup", key: "fu1", nodeId: "B1", text: "Add the Swiss sources" }); await w.runner.drain();
    expect(w.node("B1").status).toBe("running");
    w.finish("B1", 2, "t2"); await w.runner.drain();
    const merges = Object.values(w.flow().merges);
    const second = merges.find((m) => m.basis.B1 === 2)!;
    expect(second).toBeDefined();
    expect(second.status).toBe("delivered");
  });

  it("each seat's output is auto-delivered separately; later seats get their own merge", async () => {
    const w = await start();
    w.finish("B1"); w.finish("B2"); await w.runner.drain();
    expect(w.flow().delivered).toEqual({ B1: 1, B2: 1 });
    w.finish("B3"); await w.runner.drain();
    expect(w.flow().delivered).toEqual({ B1: 1, B2: 1, B3: 1 });
    const merges = Object.values(w.flow().merges).filter((m) => m.status === "delivered");
    expect(merges.length).toBeGreaterThanOrEqual(2);
    expect(merges.some((m) => m.basis.B3 === 1)).toBe(true);
  });

  it("the auto-delivery carries the summary and accepted claims", async () => {
    const w = await start();
    const a = w.agentOf("B1");
    w.ev({ type: "turn.completed", key: `turn:${a}:t1`, agentId: a, turnId: "t1", outcome: "completed", artifact: { uri: "report://B1", digest: "d1", rev: 1 }, predicateMet: true, summary: "Two buyers found.", findings: [{ id: "F1", claim: "Acme buys data.", sources: ["https://a.example"], limits: "One source." }, { id: "F2", claim: "Beta buys too.", sources: [] }] });
    await w.runner.drain();
    const cmd = deliverCmd(w);
    expect(cmd).toBeDefined();
    const text = cmd!.kind === "deliver" ? cmd!.text : "";
    expect(text).toMatch(/\*\*B1 r1\*\* · Two buyers found\./);
    expect(text).toMatch(/- Acme buys data\. \(https:\/\/a\.example\)/);
    expect(text).not.toMatch(/One source/); // limits stay in the Flows screen
    expect(text).toMatch(/```flow-continue\n\{"flowId":"f1"/);
    expect(text).toMatch(/- Beta buys too\./); // auto-delivery accepts all findings
  });

  it("the auto-delivery names the branches not included yet", async () => {
    const w = await start();
    w.finish("B1"); await w.runner.drain();
    const cmd = deliverCmd(w);
    expect(cmd).toBeDefined();
    expect(cmd!.kind === "deliver" && cmd!.text).toMatch(/Not included yet: B2, B3/);
  });

  it("no duplicate delivery while one is in flight", async () => {
    const w = await start();
    w.remote.faults.set("deliver", "ambiguous-applied");
    w.finish("B1"); await w.runner.drain();
    // Count deliver commands: should be exactly one despite the ambiguous receipt
    const delivers = w.store.outbox("pending", "done", "dispatching").filter((r) => r.cmd.kind === "deliver");
    expect(delivers.length).toBe(1);
  });

  it("an uncertain delivery does not trigger a second auto-deliver for the same basis", async () => {
    const w = await start();
    w.remote.faults.set("deliver", "ambiguous-lost"); w.remote.inspectInconclusive = true;
    w.finish("B1"); await w.runner.drain();
    const m = autoMerge(w)!;
    expect(m.status).toBe("uncertain");
    // Ticks should not create a second delivery
    const mergesBefore = Object.keys(w.flow().merges).length;
    w.clock.advance(5); w.runner.tick();
    expect(Object.keys(w.flow().merges).length).toBe(mergesBefore);
  });
});

describe("crashes around external effects", () => {
  it("crash before a launch: restart launches exactly once", async () => {
    const w = world();
    w.runner.ingest(created("f1", RESEARCH));
    w.store.mark("f1:B1#1:launch", "dispatching"); // crashed after claiming, before calling Paseo
    w.restart(); await w.runner.recover();
    expect(w.remote.raw.launch).toBe(2);
    expect(w.node("B1").status).toBe("running");
  });

  it("crash after a launch, before its receipt was stored: restart adopts the agent, no duplicate", async () => {
    const w = world();
    w.runner.ingest(created("f1", RESEARCH));
    const cmd = w.store.outbox("pending")[0].cmd;
    w.store.mark(cmd.opKey, "dispatching");
    if (cmd.kind === "launch") await w.remote.launch(cmd); // the effect happened, then the process died
    w.restart(); await w.runner.recover();
    expect(w.remote.raw.launch).toBe(2); // B1 once before the crash, B2 once after
    expect(w.node("B1").status).toBe("running");
    expect(w.agentOf("B1")).toBe("agent-1");
  });

  it("transport error after the effect: inspect finds it, no relaunch", async () => {
    const w = world();
    w.remote.faults.set("launch", "ambiguous-applied");
    w.runner.ingest(created("f1", RESEARCH)); await w.runner.drain();
    expect(w.remote.raw.launch).toBe(2); // inspect found B1; no second call
    expect(w.node("B1").status).toBe("running");
  });

  it("receipt missing and inspection inconclusive: the step is unknown and asks for reconciliation", async () => {
    const w = world();
    w.remote.faults.set("launch", "ambiguous-lost");
    w.remote.inspectInconclusive = true;
    w.runner.ingest(created("f1", RESEARCH)); await w.runner.drain();
    expect(w.node("B1").status).toBe("unknown");
    expect(w.node("B1").reason).toMatch(/Not relaunched/);
    expect(w.remote.agents.has("f1:B1#1:launch")).toBe(false);
    expect(w.node("B1").attempts).toEqual(["B1#1"]); // not relaunched; B3 took the released slot
  });

  it("a definite refusal fails the step without retry", async () => {
    const w = world();
    w.remote.faults.set("launch", "definite");
    w.runner.ingest(created("f1", RESEARCH)); await w.runner.drain();
    expect(w.node("B1").status).toBe("failed");
    expect(w.node("B1").reason).toBe("Launch failed: profile not allowed");
  });

  it("crash after a delivery, before its receipt: restart finds it, the origin gets one message", async () => {
    const w = await start();
    w.remote.faults.set("deliver", "ambiguous-applied"); // the deliver succeeds but the receipt is lost (simulates crash after effect)
    w.finish("B1"); await w.runner.drain();
    const autoM = Object.values(w.flow().merges).find((m) => m.id.startsWith("m-auto-"))!;
    expect(autoM).toBeDefined();
    expect(w.remote.raw.deliver).toBe(1); // inspect confirmed it landed
    expect(autoM.status).toBe("delivered");
  });

  it("crash around an answer send: restart sends it at most once, to the same session", async () => {
    const w = await start();
    const agent = w.agentOf("B1");
    w.ev({ type: "turn.asked", key: "ask", agentId: agent, turnId: "t1", question: "Scope?", options: [], multi: false });
    await w.runner.drain(); // B3 takes the released slot
    w.finish("B2"); await w.runner.drain(); // frees a slot for the answer
    w.ev({ type: "action.answered", key: "ans", actionId: "B1-q1", version: 1, text: "EU" });
    const cmd = w.store.outbox("pending").find((r) => r.cmd.kind === "send")!.cmd;
    w.store.mark(cmd.opKey, "dispatching");
    if (cmd.kind === "send") await w.remote.send(cmd); // sent, then the process died
    w.restart(); await w.runner.recover();
    w.restart(); await w.runner.recover();
    expect(w.remote.raw.send).toBe(1);
    expect(w.remote.sends).toEqual([{ opKey: cmd.opKey, agentId: agent, text: "EU" }]);
  });

  it("lost delivery receipt with inconclusive inspection marks the auto-merge uncertain", async () => {
    const w = await start();
    w.remote.faults.set("deliver", "ambiguous-lost"); w.remote.inspectInconclusive = true;
    w.finish("B1"); await w.runner.drain();
    const autoM = Object.values(w.flow().merges).find((m) => m.id.startsWith("m-auto-"))!;
    expect(autoM).toBeDefined();
    expect(autoM.status).toBe("uncertain");
    expect(w.store.outbox("pending", "done").some((r) => r.cmd.kind === "reconcile")).toBe(true);
  });
});

describe("persistence", () => {
  it("a restart replays to the same state and enqueues nothing new", async () => {
    const w = await start();
    w.finish("B1"); await w.runner.drain();
    w.ev({ type: "turn.asked", key: "ask", agentId: w.agentOf("B2"), turnId: "t1", question: "Scope?", options: ["EU"], multi: false });
    const before = JSON.stringify(w.store.state);
    const outboxBefore = w.store.outbox("pending", "dispatching", "done", "uncertain").length;
    w.restart();
    expect(JSON.stringify(w.store.state)).toBe(before);
    expect(w.store.outbox("pending", "dispatching", "done", "uncertain").length).toBe(outboxBefore);
  });

  it("a running flow keeps its pinned profile version after the profile changes", async () => {
    const w = await start();
    const v2 = PROFILES.map((p) => (p.id === "buyer" ? { ...p, v: 2, model: "gpt-6-sol" } : p));
    w.runner.ingest(created("f2", RESEARCH, 0, [...PROFILES, ...v2]));
    expect(w.flow("f1").attempts["B1#1"].profile).toBe("buyer@v1");
    expect(w.flow("f2").attempts["B1#1"].profile).toBe("buyer@v2");
  });
});

describe("advisor review fixes", () => {
  it("a follow-up is a new attempt on the same session; the first keeps its result", async () => {
    const w = await start();
    w.finish("B1"); await w.runner.drain();
    w.finish("B2"); await w.runner.drain();
    w.ev({ type: "node.followup", key: "fu", nodeId: "B1", text: "Add Swiss sources" }); await w.runner.drain();
    const f = w.flow();
    expect(w.node("B1").attempts).toEqual(["B1#1", "B1#2"]);
    expect(f.attempts["B1#1"].result).toEqual({ kind: "done" });
    expect(f.attempts["B1#2"].agentId).toBe(f.attempts["B1#1"].agentId);
    expect(w.remote.raw.launch).toBe(3); // B1, B2, B3; the follow-up made no new session
  });

  it("a follow-up after the flow finished reopens it and sends to the same session", async () => {
    const w = await start({ ...RESEARCH, nodes: [RESEARCH.nodes[0], { id: "join", kind: "join", task: "All report", needs: ["B1"] }] });
    w.finish("B1"); await w.runner.drain();
    expect(w.flow().state).toBe("done");
    w.ev({ type: "node.followup", key: "fu-done", nodeId: "B1", text: "Cite the file" }); await w.runner.drain();
    expect(w.flow().state).toBe("running");
    expect(w.remote.sends.map((s) => s.agentId)).toEqual([w.agentOf("B1")]);
  });

  it("a fork mid-run is a new node in plan revision 2 and launches its own session", async () => {
    const w = await start({ ...RESEARCH, maxActive: 3 });
    w.finish("B2"); await w.runner.drain();
    const r = w.ev({ type: "node.forked", key: "fork1", node: { id: "B2a", kind: "seat", profile: "analyst", task: "Only verified revenue", forkOf: "B2" } });
    expect(r.applied).toBe(true);
    await w.runner.drain();
    expect(w.flow().planRev).toBe(2);
    expect(w.node("B2a").status).toBe("running");
    const brief = w.store.outbox("done").map((x) => x.cmd).find((c) => c.kind === "launch" && c.attemptId === "B2a#1");
    expect(brief?.kind === "launch" && brief.brief).toMatch(/^B2 r1/m);
  });

  it("a fork that would create a cycle or use an unknown profile is rejected", async () => {
    const w = await start();
    expect(w.ev({ type: "node.forked", key: "fx", node: { id: "B9", kind: "seat", profile: "ghost", task: "x", forkOf: "B1" } }).rejected).toMatch(/does not exist/);
    expect(w.ev({ type: "node.forked", key: "fy", node: { id: "W9", kind: "adapter", adapter: { script: "wait-ci" }, task: "x", forkOf: "B1" } }).rejected).toMatch(/Only a seat/);
    expect(w.flow().planRev).toBe(1);
  });

  it("two overlapping drains do not dispatch a command twice", async () => {
    const w = world();
    w.runner.ingest(created("f1", RESEARCH));
    await Promise.all([w.runner.drain(), w.runner.drain()]);
    expect(w.remote.raw.launch).toBe(2);
  });

  it("a command that never takes effect stops after 3 tries and asks for reconciliation", async () => {
    const w = world();
    w.remote.always.set("launch", "ambiguous-lost");
    w.runner.ingest(created("f1", RESEARCH));
    await w.runner.drain();
    expect(w.remote.raw.launch).toBe(9); // 3 tries each for B1, B2 and then B3, which took a released slot
    expect(w.node("B1").status).toBe("unknown");
    expect(w.node("B1").reason).toMatch(/3 tries/);
  });

  it("a refused send fails the step and frees its slot", async () => {
    const w = await start();
    const agent = w.agentOf("B1");
    w.ev({ type: "turn.asked", key: "ask", agentId: agent, turnId: "t1", question: "Scope?", options: [], multi: false });
    await w.runner.drain(); w.finish("B2"); await w.runner.drain();
    w.remote.faults.set("send", "definite");
    w.ev({ type: "action.answered", key: "ans", actionId: "B1-q1", version: 1, text: "EU" });
    await w.runner.drain();
    expect(w.node("B1").status).toBe("failed");
    expect(w.node("B1").reason).toBe("Message refused: agent archived");
  });

  it("a late question from a cancelled step is not shown", async () => {
    const w = await start();
    const agent = w.agentOf("B1");
    w.ev({ type: "flow.cancelled", key: "c" });
    expect(w.ev({ type: "turn.asked", key: "late", agentId: agent, turnId: "t9", question: "Still there?", options: [], multi: false }).rejected).toMatch(/cancelled. Not shown/);
  });

  it("one turn is classified once: asked and completed share the turn key", async () => {
    const w = await start();
    const agent = w.agentOf("B1");
    w.ev({ type: "turn.asked", key: `turn:${agent}:t1`, agentId: agent, turnId: "t1", question: "Scope?", options: [], multi: false });
    expect(w.ev({ type: "turn.completed", key: `turn:${agent}:t1`, agentId: agent, turnId: "t1", outcome: "completed" }).duplicate).toBe(true);
    expect(w.node("B1").status).toBe("needs_input");
  });

  it("reconcile: a launch that happened is adopted; one that did not runs again with a new key", async () => {
    const w = world();
    w.remote.faults.set("launch", "ambiguous-lost"); w.remote.inspectInconclusive = true;
    w.runner.ingest(created("f1", RESEARCH)); await w.runner.drain();
    expect(w.node("B1").status).toBe("unknown");
    w.remote.inspectInconclusive = false;
    w.finish("B2"); await w.runner.drain(); // B3 holds the other slot
    w.ev({ type: "op.reconciled", key: "rec1", opKey: "f1:B1#1:launch", happened: false });
    await w.runner.drain();
    expect(w.node("B1").attempts).toEqual(["B1#1", "B1#2"]);
    expect(w.node("B1").status).toBe("running");
    expect(w.flow().attempts["B1#2"].opKey).toBe("f1:B1#2:launch");
  });

  it("reconcile: a launch that happened is adopted with its agent, no relaunch", async () => {
    const w = world();
    w.remote.faults.set("launch", "ambiguous-applied"); w.remote.inspectInconclusive = true;
    w.runner.ingest(created("f1", RESEARCH)); await w.runner.drain();
    expect(w.node("B1").status).toBe("unknown");
    w.ev({ type: "op.reconciled", key: "rec", opKey: "f1:B1#1:launch", happened: true, agentId: "agent-1" });
    expect(w.node("B1").status).toBe("running");
    expect(w.agentOf("B1")).toBe("agent-1");
    expect(w.node("B1").attempts).toEqual(["B1#1"]);
  });

  it("the release gate approves only by choice, never by free text", async () => {
    const w = await start(PIPELINE);
    w.finish("build"); await w.runner.drain(); w.finish("review"); await w.runner.drain();
    w.remote.script.push({ ok: true, remote: "succeeded" }); w.clock.advance(2); w.runner.tick(); await w.runner.drain();
    expect(w.ev({ type: "action.answered", key: "a1", actionId: "release-q1", version: 1, text: "Approved? No" }).rejected).toBe("Choose Approve or Reject.");
    expect(w.node("release").status).toBe("needs_input");
  });

  it("a new build after approval reopens the gate and stops the deploy wait", async () => {
    const w = await start(PIPELINE);
    w.finish("build"); await w.runner.drain(); w.finish("review"); await w.runner.drain();
    w.remote.script.push({ ok: true, remote: "succeeded" }); w.clock.advance(2); w.runner.tick(); await w.runner.drain();
    w.ev({ type: "action.answered", key: "a1", actionId: "release-q1", version: 1, choice: "Approve", text: "" });
    expect(w.flow().nodes.release.approval).toEqual({ build: { rev: 1, digest: "d1" }, review: { rev: 1, digest: "d1" } });
    expect(w.node("deploy").status).toBe("waiting");
    w.ev({ type: "node.followup", key: "fu", nodeId: "build", text: "Rebuild with the fix" }); await w.runner.drain();
    w.finish("build", 2, "t2"); await w.runner.drain();
    expect(w.node("release").status).toBe("needs_input");
    expect(w.node("release").reason).toMatch(/build changed after approval \(now r2, d2\)/);
    expect(w.node("deploy").status).toBe("blocked");
    expect(w.flow().waits["deploy-wait"]).toBeUndefined();
  });

  it("scenario A: two flows run at once, each within its own limit", async () => {
    const w = world();
    w.runner.ingest(created("f1", RESEARCH)); w.runner.ingest(created("f2", { ...RESEARCH, maxActive: 1 }));
    await w.runner.drain();
    const running = (id: string) => Object.values(w.flow(id).nodes).filter((n) => n.status === "running").length;
    expect([running("f1"), running("f2")]).toEqual([2, 1]);
  });

  it("quiet ticks are not stored as events", async () => {
    const w = await start();
    const n = w.store.eventCount();
    for (let t = 1; t <= 20; t++) { w.clock.t = t; w.runner.tick(); }
    expect(w.store.eventCount()).toBe(n);
    w.restart();
    expect(w.store.state.now).toBe(20);
  });
});

describe("ready to merge (issue 14)", () => {
  it("a flow whose steps all ended auto-delivers and finishes cleanly", async () => {
    const w = await start({ ...RESEARCH, maxActive: 3, nodes: RESEARCH.nodes.filter((n) => n.id !== "synth") });
    for (const n of ["B1", "B2", "B3"]) w.finish(n);
    await w.runner.drain();
    expect(readyToMerge(w.flow())).toBe(false);
    const autoM = Object.values(w.flow().merges).find((m) => m.id.startsWith("m-auto-"))!;
    expect(autoM.status).toBe("delivered");
  });
});
