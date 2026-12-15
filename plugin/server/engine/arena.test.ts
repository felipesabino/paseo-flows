// Step 5: Arena and Interrogate as compositions of seats, gates and joins. Fakes only.
import { describe, expect, it } from "vitest";
import type { Command, Finding, Plan } from "../../shared/domain";
import { PlanSchema } from "../../shared/domain";
import { admitPlan, blinded, branchFor, hostCaps, MANAGED_LAUNCHES, TEMPLATES } from "../../shared/templates";
import type { EngineEvent } from "../../shared/domain";
import { created, ORIGIN, PROFILES } from "./fixtures";
import { start, world } from "./world";

const arena = (extra = {}) => TEMPLATES["arena@v1"]({ goal: "Make the parser accept empty input", seed: "draft-1", ...extra });
const interrogate = (extra = {}) => TEMPLATES["interrogate@v1"]({ goal: "Review the retry change", seed: "draft-2", ...extra });
type W = Awaited<ReturnType<typeof start>>;
const launches = (w: W) => w.remote.launched as Extract<Command, { kind: "launch" }>[];
const launchOf = (w: W, id: string) => launches(w).find((c) => c.attemptId.startsWith(`${id}#`))!;
const report = (w: W, id: string, findings: Finding[] = [], summary = `${id} summary`) =>
  w.ev({ type: "turn.completed", key: `turn:${w.agentOf(id)}:t1`, agentId: w.agentOf(id), turnId: "t1", outcome: "completed", artifact: { uri: `flows://f1/${id}/1`, digest: `sha256:${id}`, rev: 1 }, predicateMet: true, summary, findings });
const pickAction = (w: W) => Object.values(w.flow().actions).find((a) => a.nodeId === "pick" && a.status === "open")!;

async function judged() {
  const w = await start(arena());
  report(w, "A", [{ id: "F-A-1", claim: "A passes", sources: [], repro: "npm test", expected: "pass", actual: "pass" }], "A summary");
  report(w, "B", [{ id: "F-B-1", claim: "B passes", sources: [] }], "B summary");
  await w.runner.drain();
  report(w, "judge", [], "Recommends A");
  await w.runner.drain();
  return w;
}

describe("templates are versioned generators of ordinary plans", () => {
  it("arena@v1 emits seats, a gate and pinned roles that parse as a plan", () => {
    const p = arena();
    expect(PlanSchema.parse(p)).toEqual(p);
    expect(p.template).toBe("arena@v1");
    expect(p.nodes.map((n) => `${n.id}:${n.kind}`)).toEqual(["A:seat", "B:seat", "judge:seat", "pick:gate", "verify:seat"]);
    expect(p.nodes.find((n) => n.id === "pick")!.select).toEqual(["A", "B"]);
    expect(p.roles!.map((r) => `${r.id}@v${r.v}`)).toEqual(["candidate@v1", "judge@v1", "verifier@v1"]);
  });

  it("the blind order is fixed by the seed, so a stored plan never reshuffles", () => {
    expect(arena()).toEqual(arena());
    const orders = new Set(["s1", "s2", "s3", "s4", "s5", "s6"].map((seed) => arena({ seed }).nodes[0].profile));
    expect(orders.size).toBe(2); // both profiles land on label A for some seed
  });

  it("a role override is pinned as the next version and its brief reaches the seat", async () => {
    const p = arena({ overrides: { judge: { brief: "Judge only on correctness." } } });
    expect(p.nodes.find((n) => n.id === "judge")!.role).toBe("judge@v2");
    expect(p.roles!.find((r) => r.id === "judge")).toMatchObject({ v: 2, brief: "Judge only on correctness." });
    const w = await start(p);
    report(w, "A"); report(w, "B"); await w.runner.drain();
    expect(launchOf(w, "judge").brief).toContain("Role judge@v2: Judge only on correctness.");
  });

  it("interrogate@v1 gives each reviewer a different hypothesis and has no fix step", () => {
    const p = interrogate();
    const reviewers = p.nodes.filter((n) => n.role === "reviewer@v1");
    expect(new Set(reviewers.map((n) => n.task)).size).toBe(reviewers.length);
    expect(p.nodes.map((n) => n.id)).toEqual(["R1", "R2", "repro"]);
    expect(p.nodes.some((n) => /fix/i.test(n.id))).toBe(false);
  });
});

describe("arena: isolation and fair comparison", () => {
  it("candidates get byte-identical briefs and see no other candidate's work", async () => {
    const w = await start(arena());
    const [a, b] = [launchOf(w, "A"), launchOf(w, "B")];
    expect(a.brief).toBe(b.brief);
    expect(a.brief).not.toMatch(/Inputs:/);
  });

  it("each candidate launches in its own isolated copy, never the origin checkout", async () => {
    const w = world();
    w.runner.ingest({ ...created("f1", arena()), origin: { ...ORIGIN, cwd: "/tmp/origin-checkout" } } as EngineEvent);
    await w.runner.drain();
    const [a, b] = [launchOf(w, "A").isolation, launchOf(w, "B").isolation];
    expect(a && b).toBeTruthy();
    expect(a!.key).not.toBe(b!.key);
    expect([a!.key, b!.key]).not.toContain(w.flow().origin.cwd);
  });

  it("the plan check refuses a candidate that reads another candidate, or a different brief", () => {
    const p = arena();
    const leak: Plan = { ...p, nodes: p.nodes.map((n) => (n.id === "B" ? { ...n, needs: ["A"] } : n)) };
    expect(admitPlan(leak, PROFILES, hostCaps(true)).errors.join(" ")).toMatch(/Candidate "B" (must have the same|can see candidate A)/);
    const unfair: Plan = { ...p, nodes: p.nodes.map((n) => (n.id === "B" ? { ...n, task: "A hint" } : n)) };
    expect(admitPlan(unfair, PROFILES, hostCaps(true)).errors).toContain('Candidate "B" must have the same task, inputs and role as "A".');
  });

  it("no follow-up or fork reaches a candidate before selection", async () => {
    const w = await start(arena());
    report(w, "A");
    expect(blinded(w.flow(), "A")).toBe(true);
    expect(w.ev({ type: "node.followup", key: "fu1", nodeId: "A", text: "Try harder" }).rejected).toMatch(/before the selection/);
    expect(w.ev({ type: "node.forked", key: "fk1", node: { id: "A2", kind: "seat", task: "x", forkOf: "A", profile: "builder" } }).rejected).toMatch(/before the selection/);
  });
});

describe("arena: blind judging, explicit selection, independent verification", () => {
  it("the judge sees each candidate under its label only: no profile, provider or model", async () => {
    const w = await judged();
    const brief = launchOf(w, "judge").brief;
    expect(brief).toContain("Candidate A");
    expect(brief).toContain("A summary");
    expect(brief).toContain("F-A-1: A passes (repro: npm test; expected: pass; actual: pass)");
    for (const leak of ["builder", "challenger", "claude", "codex", "gpt-6-luna"]) expect(brief.toLowerCase()).not.toContain(leak);
  });

  it("the selection gate asks the human with the candidate labels; nothing is picked or verified automatically", async () => {
    const w = await judged();
    expect(w.node("pick").status).toBe("needs_input");
    expect(pickAction(w).options).toEqual(["A", "B", "Reject"]);
    expect(w.node("verify").status).toBe("blocked");
    const a = pickAction(w);
    expect(w.ev({ type: "action.answered", key: "ans0", actionId: a.id, version: a.version, choice: "Approve", text: "" }).rejected).toMatch(/Pick one of A, B/);
  });

  it("a separate seat verifies only the selected candidate", async () => {
    const w = await judged();
    const a = pickAction(w);
    w.ev({ type: "action.answered", key: "ans1", actionId: a.id, version: a.version, choice: "B", text: "" });
    await w.runner.drain();
    expect(w.node("pick")).toMatchObject({ status: "done", selected: "B" });
    expect(blinded(w.flow(), "A")).toBe(false);
    const v = launchOf(w, "verify");
    expect(v.brief).toContain("sha256:B");
    expect(v.brief).not.toContain("sha256:A");
    expect([w.agentOf("A"), w.agentOf("B"), w.agentOf("judge")]).not.toContain(w.agentOf("verify"));
    expect(v.isolation!.key).not.toBe(launchOf(w, "B").isolation!.key);
  });

  it("Reject means no winner: the verifier never launches", async () => {
    const w = await judged();
    const a = pickAction(w);
    w.ev({ type: "action.answered", key: "ans2", actionId: a.id, version: a.version, choice: "Reject", text: "Both fail the edge case" });
    await w.runner.drain();
    expect(w.node("pick").status).toBe("failed");
    expect(launches(w).some((c) => c.attemptId.startsWith("verify#"))).toBe(false);
  });

  it("a failed candidate drops out: the judge and the gate see only the others", async () => {
    const w = await start(arena());
    w.ev({ type: "turn.completed", key: `turn:${w.agentOf("A")}:t1`, agentId: w.agentOf("A"), turnId: "t1", outcome: "failed", error: "crashed" });
    report(w, "B");
    await w.runner.drain();
    expect(launchOf(w, "judge").blindDiffs?.map((d) => d.label)).toEqual(["B"]); // no diff of the failed candidate either
    report(w, "judge");
    await w.runner.drain();
    expect(pickAction(w).options).toEqual(["B", "Reject"]);
  });
});

describe("launch budget cannot be bypassed through a template", () => {
  it("refuses a plan that raises its own budget above the operator limit", () => {
    expect(admitPlan({ ...arena(), launchBudget: 100 }, PROFILES, hostCaps(true)).errors[0]).toMatch(`operator limit is ${MANAGED_LAUNCHES}`);
  });

  it("refuses an expansion with more seats than the budget at plan check", () => {
    const big = arena({ seats: ["builder", "builder", "builder", "builder", "builder", "builder"] });
    expect(admitPlan({ ...big, launchBudget: 7 }, PROFILES, hostCaps(true)).errors).toContain("The plan needs 8 launches; the launch budget is 7.");
    expect(admitPlan(big, PROFILES, hostCaps(true)).errors).toEqual([]);
  });

  it("every template launch counts against the flow budget", async () => {
    const w = await judged();
    const a = pickAction(w);
    w.ev({ type: "action.answered", key: "ans3", actionId: a.id, version: a.version, choice: "A", text: "" });
    await w.runner.drain();
    expect(w.flow().budget.launchesUsed).toBe(4);
    expect(w.remote.launches).toBe(4);
  });
});

describe("capability checks at plan check", () => {
  it("live: an isolated seat is refused without a git checkout to copy, and admitted with one", () => {
    expect(admitPlan(arena(), PROFILES, hostCaps(false)).errors.join(" ")).toMatch(/needs an isolated copy, which needs an origin with a git checkout/);
    expect(admitPlan(arena(), PROFILES, hostCaps(false, true)).errors).toEqual([]);
  });

  it("a role that needs isolation refuses a profile without it", () => {
    const p = arena({ seats: ["builder", "analyst"] });
    expect(admitPlan(p, PROFILES, hostCaps(true)).errors.join(" ")).toMatch(/must use a profile with an isolated copy; analyst has webAndOwnReports/);
  });

  it("pstack instructions on a provider without pstack: a warning, and the brief leaves them out", async () => {
    const { warnings } = admitPlan(arena(), PROFILES, hostCaps(true));
    expect(warnings).toContain('Seat "judge" runs on codex, which has no pstack skills: its judge@v1 brief is adapted (the pstack instruction is left out).');
    const w = await judged();
    expect(launchOf(w, "judge").brief).not.toContain("pstack");
  });

  it("a plan cannot redefine a built-in role under its version or drop its isolation", () => {
    const p = arena();
    const tampered: Plan = { ...p, roles: p.roles!.map((r) => (r.id === "candidate" ? { ...r, requires: [] } : r)), nodes: p.nodes.map((n) => (n.role === "candidate@v1" ? { ...n, profile: "analyst" } : n)) };
    const errors = admitPlan(tampered, PROFILES, hostCaps(false)).errors;
    expect(errors).toContain("Role candidate@v1 differs from the built-in candidate@v1; a changed role needs a new version.");
    expect(errors).toContain("Role candidate@v1 drops isolation, which candidate requires.");
    const bumped: Plan = { ...tampered, roles: tampered.roles!.map((r) => (r.id === "candidate" ? { ...r, v: 2 } : r)), nodes: tampered.nodes.map((n) => (n.role === "candidate@v1" ? { ...n, role: "candidate@v2" } : n)) };
    expect(admitPlan(bumped, PROFILES, hostCaps(false)).errors).toContain("Role candidate@v2 drops isolation, which candidate requires.");
  });

  it("a role override that requires pstack refuses a Codex seat", () => {
    const p = arena({ overrides: { judge: { requires: ["pstack"] } } });
    expect(admitPlan(p, PROFILES, hostCaps(true)).errors).toContain('Seat "judge" (role judge@v2) needs pstack, which codex lacks.');
  });
});

describe("interrogate: reproduce in disposable copies, fixes separate", () => {
  it("reviewers and the reproducer each run in their own copy; the reproducer gets every finding with its command", async () => {
    const w = await start(interrogate());
    report(w, "R1", [{ id: "F-R1-1", claim: "Empty input crashes", sources: [], repro: "node repro.js ''", expected: "[]", actual: "TypeError" }]);
    report(w, "R2", []);
    await w.runner.drain();
    const keys = ["R1", "R2", "repro"].map((id) => launchOf(w, id).isolation?.key);
    expect(new Set(keys).size).toBe(3);
    expect(launchOf(w, "repro").brief).toContain("F-R1-1: Empty input crashes (repro: node repro.js ''; expected: []; actual: TypeError)");
    report(w, "repro", [{ id: "F-R1-1", claim: "Empty input crashes", sources: [], verdict: "confirmed" }]);
    await w.runner.drain();
    expect(w.flow().state).toBe("done");
    expect(Object.keys(w.flow().nodes)).toEqual(["R1", "R2", "repro"]); // no fix step was added
  });
});

describe("Felipe's 2026-12-15 decisions", () => {
  it("a blind candidate's question is answered to that candidate only", async () => {
    const w = await start(arena());
    w.ev({ type: "turn.asked", key: `turn:${w.agentOf("A")}:q1`, agentId: w.agentOf("A"), turnId: "q1", question: "Empty input: [] or error?", options: ["[]", "error"], multi: false });
    const q = Object.values(w.flow().actions).find((a) => a.nodeId === "A" && a.status === "open")!;
    expect(blinded(w.flow(), "A")).toBe(true);
    w.ev({ type: "action.answered", key: "qa", actionId: q.id, version: q.version, choice: "[]", text: "" });
    await w.runner.drain();
    expect(w.remote.sends.map((s) => s.agentId)).toEqual([w.agentOf("A")]);
    expect(w.remote.sends[0].text).toBe("[]");
  });

  it("after the pick the auto-deliveries include the winner's findings (plus judge and verifier) but not the loser", async () => {
    const w = await judged();
    const a = pickAction(w);
    w.ev({ type: "action.answered", key: "pickA", actionId: a.id, version: a.version, choice: "A", text: "" });
    await w.runner.drain();
    report(w, "verify", [{ id: "F-V-1", claim: "A rerun passes", sources: [] }]);
    await w.runner.drain();
    const allBases = Object.values(w.flow().merges).filter((m) => m.status === "delivered").flatMap((m) => Object.keys(m.basis));
    expect(allBases).toContain("A");
    expect(allBases).toContain("judge");
    expect(allBases).toContain("verify");
    expect(allBases).not.toContain("B"); // the loser is never delivered
    expect(w.flow().nodes.B.findings).toHaveLength(1); // the loser stays visible in the flow
  });

  it("no winner: no candidate's findings reach any auto-delivery", async () => {
    const w = await judged();
    const a = pickAction(w);
    w.ev({ type: "action.answered", key: "rej", actionId: a.id, version: a.version, choice: "Reject", text: "" });
    await w.runner.drain();
    const allBases = Object.values(w.flow().merges).filter((m) => m.status === "delivered").flatMap((m) => Object.keys(m.basis));
    expect(allBases).toContain("judge");
    expect(allBases).not.toContain("A");
    expect(allBases).not.toContain("B");
  });
});

describe("per-seat worktrees: base and cleanup", () => {
  const cleanups = (w: W) => w.store.outbox("pending", "done", "dispatching").filter((r) => r.cmd.kind === "cleanup");
  async function verified() {
    const w = await judged();
    const a = pickAction(w);
    w.ev({ type: "action.answered", key: "pickB", actionId: a.id, version: a.version, choice: "B", text: "" });
    await w.runner.drain();
    return w;
  }

  it("the verifier's copy starts from the picked candidate's copy", async () => {
    const w = await verified();
    expect(launchOf(w, "verify").isolation!.from).toBe(launchOf(w, "B").isolation!.key);
    expect(launchOf(w, "A").isolation!.from).toBeUndefined();
  });

  it("a done flow auto-delivers and archives its seat copies", async () => {
    const w = await verified();
    report(w, "verify");
    await w.runner.drain();
    expect(w.flow().state).toBe("done");
    // Auto-delivery fires and archives copies in one drain
    expect(cleanups(w)).toHaveLength(1);
    expect(w.remote.cleanups).toEqual(["f1"]);
    expect(w.ev({ type: "node.followup", key: "fu", nodeId: "verify", text: "Check again" }).rejected).toMatch(/archived.*Fork it/);
  });

  it("a fork starts from the forked step's copy; an added seat from the one isolated step it needs", async () => {
    const w = await verified();
    report(w, "verify");
    await w.runner.drain();
    expect(w.ev({ type: "node.forked", key: "fk", node: { id: "B2", kind: "seat", task: "Wider cards", forkOf: "B", profile: launchOf(w, "B").profile.id } }).rejected).toBeUndefined();
    await w.runner.drain();
    expect(w.flow().state).toBe("running");
    expect(launchOf(w, "B2").isolation!.from).toBe(launchOf(w, "B").isolation!.key);
    report(w, "B2");
    await w.runner.drain();
    expect(w.ev({ type: "node.added", key: "ad", node: { id: "V2", kind: "seat", task: "Verify B2", needs: ["B2"], profile: launchOf(w, "verify").profile.id } }).rejected).toBeUndefined();
    await w.runner.drain();
    expect(launchOf(w, "V2").isolation!.from).toBe(launchOf(w, "B2").isolation!.key);
    expect(w.ev({ type: "node.added", key: "ad2", node: { id: "G", kind: "gate", task: "x" } }).rejected).toMatch(/Only a seat/);
  });

  it("the auto-delivery links a seat's screenshot on its branch; a later seat's brief carries the summary, findings and branch", async () => {
    const w = await verified();
    report(w, "verify", [{ id: "F-V-1", claim: "The graph renders.", sources: ["shots/graph.png", "/abs/wide.png", "plugin/graph.tsx"] }], "Checked B.");
    await w.runner.drain();
    // Find the deliver command that includes verify's findings
    const cmds = w.store.outbox("pending", "done", "dispatching").filter((r) => r.cmd.kind === "deliver").map((r) => r.cmd);
    const verifyCmd = cmds.find((c) => c.kind === "deliver" && c.text.includes("F-V-1"))!;
    expect(verifyCmd).toBeDefined();
    const text = verifyCmd.kind === "deliver" ? verifyCmd.text : "";
    const branch = branchFor(launchOf(w, "verify").isolation!.key);
    expect(text).toContain(`![F-V-1](${branch}:shots/graph.png)`);
    expect(text).toContain("![F-V-1](file:///abs/wide.png)");
    expect(text).not.toContain("plugin/graph.tsx"); // file sources stay in the Flows screen
    expect(launchOf(w, "verify").brief).toContain("B r1");
  });

  it("a cancelled flow archives its seat copies; a failed one keeps them for inspection", async () => {
    const c = await start(arena());
    c.ev({ type: "flow.cancelled", key: "x" });
    await c.runner.drain();
    expect(c.remote.cleanups).toEqual(["f1"]);
    const r = await judged();
    const a = pickAction(r);
    r.ev({ type: "action.answered", key: "rej", actionId: a.id, version: a.version, choice: "Reject", text: "" });
    await r.runner.drain();
    expect(r.node("verify").reason).toMatch(/required step before verify failed/); // the flow waits on you: copies kept
    expect(cleanups(r)).toHaveLength(0);
  });

  it("a flow without isolated seats never asks for a cleanup", async () => {
    const w = await start();
    w.ev({ type: "flow.cancelled", key: "x" });
    await w.runner.drain();
    expect(cleanups(w)).toHaveLength(0);
  });
});
