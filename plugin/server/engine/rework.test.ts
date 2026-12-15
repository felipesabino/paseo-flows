import { describe, expect, it } from "vitest";
import type { Finding, PlanInput } from "../../shared/domain";
import { FindingSchema } from "../../shared/domain";
import { parseReport } from "../../shared/report";
import { hasRejectFinding, isRejectedGate, isRejectedVerifier, MAX_REWORK_ROUNDS, reworkRounds, reworkStatus } from "../../shared/rework";
import { TEMPLATES } from "../../shared/templates";
import { APPROVE, REJECT } from "./reduce";
import { start } from "./world";

const VERIFY_PLAN: PlanInput = {
  version: 1,
  goal: "Build and verify seat repo check",
  done: "Deliverable committed with clean tree and verified",
  maxActive: 2,
  nodes: [
    {
      id: "B1",
      kind: "seat",
      profile: "builder",
      task: "Implement seat-repo probe",
      done: "seat-repo.ts committed with tests",
      check: { deliverable: "plugin/server/seat-repo.ts", verify: "npx vitest run seat-repo.test.ts" },
    },
    {
      id: "V1",
      kind: "seat",
      profile: "verifier",
      task: "Verify B1 deliverable and run tests",
      done: "Every check passes",
      check: { deliverable: "plugin/server/seat-repo.ts", verify: "npx vitest run seat-repo.test.ts" },
      needs: ["B1"],
    },
  ],
};

const GATED_PLAN: PlanInput = {
  version: 1,
  goal: "Build, verify, approve and ship",
  done: "Gate approved and ship finished",
  maxActive: 2,
  nodes: [
    {
      id: "B1",
      kind: "seat",
      profile: "builder",
      task: "Implement feature",
      check: { deliverable: "src/feature.ts", verify: "npm test" },
    },
    {
      id: "V1",
      kind: "seat",
      profile: "verifier",
      task: "Verify feature",
      needs: ["B1"],
    },
    {
      id: "G1",
      kind: "gate",
      task: "Approve feature release",
      needs: ["V1"],
    },
    {
      id: "ship",
      kind: "seat",
      profile: "lead",
      task: "Ship feature",
      needs: ["G1"],
    },
  ],
};

function completeWith(w: Awaited<ReturnType<typeof start>>, id: string, findings: Finding[], summary = `${id} summary`, predicateMet = true) {
  return w.ev({
    type: "turn.completed",
    key: `turn:${w.agentOf(id)}:t1`,
    agentId: w.agentOf(id),
    turnId: "t1",
    outcome: "completed",
    artifact: { uri: `flows://f1/${id}/1`, digest: `sha256:${id}`, rev: 1 },
    predicateMet,
    summary,
    findings,
  });
}

const launchOf = (w: Awaited<ReturnType<typeof start>>, id: string) =>
  w.remote.launched.find((c) => c.kind === "launch" && c.attemptId === `${id}#1`);

describe("verifier reject signal", () => {
  it("FindingSchema accepts passed and rejected verdicts alongside reproducer verdicts", () => {
    for (const verdict of ["confirmed", "unconfirmed", "dismissed", "passed", "rejected"] as const) {
      expect(FindingSchema.safeParse({ id: "F1", claim: "check", verdict }).success).toBe(true);
    }
    expect(FindingSchema.safeParse({ id: "F1", claim: "check", verdict: "maybe" }).success).toBe(false);
  });

  it("parseReport accepts a verifier report with a rejected finding", () => {
    const parsed = parseReport('```flow-report\n{"status":"done","summary":"One test failed.","findings":[{"id":"F-V1-1","claim":"Empty input fails","sources":[],"repro":"npm test","expected":"pass","actual":"fail","verdict":"rejected"}]}\n```');
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.report.status === "done") {
      expect(parsed.report.findings[0].verdict).toBe("rejected");
    }
  });

  it("detects a rejected finding on a done verifier and ignores passing verifiers", async () => {
    const w = await start(VERIFY_PLAN);
    w.finish("B1");
    await w.runner.drain();
    completeWith(w, "V1", [{ id: "F-V1-1", claim: "Tests pass", sources: [], verdict: "passed" }]);
    expect(hasRejectFinding(w.node("V1"))).toBe(false);
    expect(isRejectedVerifier(w.node("V1"))).toBe(false);
    expect(reworkStatus(w.flow(), "V1")).toEqual({ kind: "none" });

    const w2 = await start(VERIFY_PLAN);
    w2.finish("B1");
    await w2.runner.drain();
    completeWith(w2, "V1", [{ id: "F-V1-1", claim: "Dirty tree probe used wrong cwd", sources: ["seat-repo.ts"], repro: "npx vitest run", expected: "fails", actual: "passed", verdict: "rejected" }]);
    expect(w2.node("V1").status).toBe("done");
    expect(hasRejectFinding(w2.node("V1"))).toBe(true);
    expect(isRejectedVerifier(w2.node("V1"))).toBe(true);
    expect(reworkStatus(w2.flow(), "V1")).toMatchObject({
      kind: "ready",
      target: "V1",
      round: 1,
      max: MAX_REWORK_ROUNDS,
      authorId: "B1",
      verifierId: "V1",
      trigger: "verifier",
    });
  });

  it("preserves findings and triggers reject signal when predicateMet is false", async () => {
    const w = await start(VERIFY_PLAN);
    w.finish("B1");
    await w.runner.drain();
    completeWith(w, "V1", [{ id: "F-V1-1", claim: "Missing regression test", sources: [] }], "Verification failed.", false);
    expect(w.node("V1").status).toBe("failed");
    expect(w.node("V1").reason).toBe("The done predicate is not met.");
    expect(w.node("V1").findings).toHaveLength(1);
    expect(isRejectedVerifier(w.node("V1"))).toBe(true);
    expect(reworkStatus(w.flow(), "V1")).toMatchObject({ kind: "ready", target: "V1", round: 1, authorId: "B1", verifierId: "V1" });
  });
});

describe("gate retry (node.retry)", () => {
  it("reopens a rejected gate, clears stale downstream dead reason, and allows approval", async () => {
    const w = await start(GATED_PLAN);
    w.finish("B1");
    await w.runner.drain();
    w.finish("V1");
    await w.runner.drain();
    expect(w.node("G1").status).toBe("needs_input");

    w.ev({ type: "action.answered", key: "rej1", actionId: "G1-q1", version: 1, choice: REJECT, text: "Need more tests" });
    expect(w.node("G1").status).toBe("failed");
    expect(isRejectedGate(w.node("G1"))).toBe(true);
    expect(w.node("ship").status).toBe("blocked");
    expect(w.node("ship").reason).toMatch(/required step before ship failed/);

    const retry = w.ev({ type: "node.retry", key: "retry1", nodeId: "G1" });
    expect(retry.applied).toBe(true);
    expect(w.node("G1").status).toBe("needs_input");
    expect(w.flow().actions["G1-q2"]).toMatchObject({ status: "open", version: 2 });
    expect(w.node("ship").reason).toBeUndefined();

    w.ev({ type: "action.answered", key: "app1", actionId: "G1-q2", version: 2, choice: APPROVE, text: "" });
    await w.runner.drain();
    expect(w.node("G1").status).toBe("done");
    expect(w.node("ship").status).toBe("running");
  });

  it("revives a done flow when retrying a terminal rejected gate", async () => {
    const terminalGatePlan: PlanInput = {
      version: 1,
      goal: "Approve final deliverable",
      done: "Gate approved",
      maxActive: 1,
      nodes: [
        { id: "B1", kind: "seat", profile: "builder", task: "Write code" },
        { id: "G1", kind: "gate", task: "Final approval", needs: ["B1"] },
      ],
    };
    const w = await start(terminalGatePlan);
    w.finish("B1");
    await w.runner.drain();
    w.ev({ type: "action.answered", key: "rej1", actionId: "G1-q1", version: 1, choice: REJECT, text: "Not ready" });
    expect(w.flow().state).toBe("done");
    expect(w.node("G1").status).toBe("failed");

    const retry = w.ev({ type: "node.retry", key: "retry1", nodeId: "G1" });
    expect(retry.applied).toBe(true);
    expect(w.flow().state).toBe("running");
    expect(w.node("G1").status).toBe("needs_input");
  });

  it("rejects node.retry on non-gate, non-failed gate, unknown step, or cancelled flow", async () => {
    const w = await start(GATED_PLAN);
    expect(w.ev({ type: "node.retry", key: "r1", nodeId: "ghost" }).rejected).toMatch(/Unknown step/);
    expect(w.ev({ type: "node.retry", key: "r2", nodeId: "B1" }).rejected).toMatch(/Only a rejected gate/);
    expect(w.ev({ type: "node.retry", key: "r3", nodeId: "G1" }).rejected).toMatch(/not rejected/);

    w.finish("B1"); await w.runner.drain();
    w.finish("V1"); await w.runner.drain();
    w.ev({ type: "action.answered", key: "rej1", actionId: "G1-q1", version: 1, choice: REJECT, text: "" });
    w.ev({ type: "flow.cancelled", key: "c1" });
    expect(w.ev({ type: "node.retry", key: "r4", nodeId: "G1" }).rejected).toMatch(/cancelled/);
  });
});

describe("rework pair creation (fix and recheck)", () => {
  it("adds fix (forkOf author, task = findings, keeps check) then recheck (forkOf verifier, needs fix) and branches recheck from fix", async () => {
    const w = await start(VERIFY_PLAN);
    w.finish("B1");
    await w.runner.drain();
    completeWith(w, "V1", [
      { id: "F-V1-1", claim: "Probe checked origin cwd instead of seat worktree", sources: ["runtime.ts:352"], repro: "npx vitest run seat-repo.test.ts", expected: "dirty rejected", actual: "returned clean", verdict: "rejected" },
      { id: "F-V1-2", claim: "Schema check passed", sources: ["domain.ts:22"], verdict: "passed" },
    ]);
    await w.runner.drain();
    expect(w.flow().state).toBe("done");

    const r = w.ev({ type: "node.rework", key: "rw1", nodeId: "V1", note: "Keep backward compat" });
    expect(r.applied).toBe(true);
    await w.runner.drain();

    expect(w.flow().state).toBe("running");
    const fix = w.node("V1-fix-1");
    const recheck = w.node("V1-recheck-1");
    expect(fix.spec).toMatchObject({
      kind: "seat",
      profile: "builder",
      forkOf: "B1",
      needs: [],
      check: VERIFY_PLAN.nodes[0].check,
      rework: { target: "V1", round: 1, role: "fix" },
    });
    expect(fix.spec.task).toContain("F-V1-1");
    expect(fix.spec.task).toContain("Probe checked origin cwd instead of seat worktree");
    expect(fix.spec.task).toContain("Keep backward compat");
    expect(fix.spec.task).not.toContain("F-V1-2");

    expect(recheck.spec).toMatchObject({
      kind: "seat",
      profile: "verifier",
      forkOf: "V1",
      needs: ["V1-fix-1"],
      check: VERIFY_PLAN.nodes[1].check,
      rework: { target: "V1", round: 1, role: "recheck" },
    });

    // fix launches immediately from B1's isolated copy; recheck stays blocked until fix finishes.
    expect(fix.status).toBe("running");
    expect(recheck.status).toBe("blocked");
    expect(reworkStatus(w.flow(), "V1")).toMatchObject({ kind: "in_progress", round: 1, fixId: "V1-fix-1", recheckId: "V1-recheck-1" });
    expect(w.ev({ type: "node.rework", key: "rw-dup", nodeId: "V1" }).rejected).toMatch(/already in progress/);

    const fixLaunch = launchOf(w, "V1-fix-1");
    expect(fixLaunch && fixLaunch.kind === "launch" ? fixLaunch.isolation?.from : undefined).toBe("f1/B1#1");

    // Once fix finishes, recheck launches from fix's isolated copy (not stale V1!).
    w.finish("V1-fix-1");
    await w.runner.drain();
    expect(w.node("V1-recheck-1").status).toBe("running");
    const recheckLaunch = launchOf(w, "V1-recheck-1");
    expect(recheckLaunch && recheckLaunch.kind === "launch" ? recheckLaunch.isolation?.from : undefined).toBe("f1/V1-fix-1#1");

    // Recheck passes -> rework completed, flow finishes cleanly, survives restart.
    completeWith(w, "V1-recheck-1", [{ id: "F-R1-1", claim: "Probe now runs in seat worktree", sources: [], verdict: "passed" }]);
    await w.runner.drain();
    expect(w.flow().state).toBe("done");
    expect(reworkStatus(w.flow(), "V1")).toMatchObject({ kind: "completed", round: 1, recheckId: "V1-recheck-1", passed: true });
    expect(reworkStatus(w.flow(), "V1-recheck-1")).toEqual({ kind: "none" });

    w.restart();
    expect(w.node("V1-fix-1").status).toBe("done");
    expect(w.node("V1-recheck-1").status).toBe("done");
    expect(reworkRounds(w.flow(), "V1")).toBe(1);
  });

  it("works after an Arena verifier reject by forking the picked candidate", async () => {
    const arena = TEMPLATES["arena@v1"]({ goal: "Fix parser edge case", seed: "seed-rw" });
    const w = await start(arena);
    w.finish("A"); w.finish("B"); await w.runner.drain();
    w.finish("judge"); await w.runner.drain();
    w.ev({ type: "action.answered", key: "pick1", actionId: "pick-q1", version: 1, choice: "A", text: "" });
    await w.runner.drain();
    completeWith(w, "verify", [{ id: "F-verify-1", claim: "Empty input still fails", sources: [], repro: "npm test", expected: "pass", actual: "fail", verdict: "rejected" }]);
    await w.runner.drain();

    const r = w.ev({ type: "node.rework", key: "rw-arena", nodeId: "verify" });
    expect(r.applied).toBe(true);
    await w.runner.drain();
    expect(w.node("verify-fix-1").spec.forkOf).toBe("A");
    expect(w.node("verify-fix-1").spec.role).toBeUndefined(); // does not inherit candidate@v1 blind role
    expect(w.node("verify-recheck-1").spec.forkOf).toBe("verify");
    expect(w.node("verify-recheck-1").spec.needs).toEqual(["verify-fix-1"]);
  });

  it("adds fix and recheck after a gate REJECT and reopens the gate once recheck finishes", async () => {
    const w = await start(GATED_PLAN);
    w.finish("B1"); await w.runner.drain();
    completeWith(w, "V1", [{ id: "F-V1-1", claim: "Edge case untested", sources: [] }]);
    await w.runner.drain();
    w.ev({ type: "action.answered", key: "rej1", actionId: "G1-q1", version: 1, choice: REJECT, text: "Add edge case test" });
    expect(w.node("G1").status).toBe("failed");

    const r = w.ev({ type: "node.rework", key: "rw-g1", nodeId: "G1" });
    expect(r.applied).toBe(true);
    await w.runner.drain();

    expect(w.node("G1-fix-1").spec).toMatchObject({ forkOf: "B1", needs: [], check: GATED_PLAN.nodes[0].check });
    expect(w.node("G1-fix-1").spec.task).toContain("Add edge case test");
    expect(w.node("G1-fix-1").spec.task).toContain("F-V1-1");
    expect(w.node("G1-recheck-1").spec).toMatchObject({ forkOf: "V1", needs: ["G1-fix-1"] });
    // Gate is reopened as blocked waiting on G1-recheck-1.
    expect(w.node("G1").status).toBe("blocked");
    expect(w.node("G1").spec.needs).toContain("G1-recheck-1");
    expect(w.node("G1-fix-1").status).toBe("running");

    w.finish("G1-fix-1"); await w.runner.drain();
    expect(w.node("G1-recheck-1").status).toBe("running");
    expect(w.node("G1").status).toBe("blocked");

    completeWith(w, "G1-recheck-1", [{ id: "F-R1-1", claim: "Edge case test passes", sources: [], verdict: "passed" }]);
    await w.runner.drain();
    expect(w.node("G1").status).toBe("needs_input");
    expect(w.flow().actions["G1-q2"]).toMatchObject({ status: "open", version: 2 });

    w.ev({ type: "action.answered", key: "app2", actionId: "G1-q2", version: 2, choice: APPROVE, text: "" });
    await w.runner.drain();
    expect(w.node("G1").status).toBe("done");
    expect(w.node("ship").status).toBe("running");
  });

  it("works after a gate REJECT when there is no separate verifier seat (B1 -> G1)", async () => {
    const simpleGate: PlanInput = {
      version: 1,
      goal: "Write and approve doc",
      done: "Gate approved",
      maxActive: 1,
      nodes: [
        { id: "B1", kind: "seat", profile: "builder", task: "Write doc", check: { deliverable: "docs/a.md", verify: "file exists" } },
        { id: "G1", kind: "gate", task: "Approve doc", needs: ["B1"] },
      ],
    };
    const w = await start(simpleGate);
    w.finish("B1"); await w.runner.drain();
    w.ev({ type: "action.answered", key: "rej", actionId: "G1-q1", version: 1, choice: REJECT, text: "Add examples" });
    expect(w.ev({ type: "node.rework", key: "rw", nodeId: "G1" }).applied).toBe(true);
    await w.runner.drain();
    expect(w.node("G1-fix-1").spec).toMatchObject({ forkOf: "B1", profile: "builder", check: { deliverable: "docs/a.md", verify: "file exists" } });
    expect(w.node("G1-recheck-1").spec).toMatchObject({ forkOf: "B1", needs: ["G1-fix-1"], profile: "verifier" });
    expect(w.node("G1").status).toBe("blocked");
  });

  it("refuses rework on a rejected Arena selection gate with blinded candidates, while allowing node.retry", async () => {
    const arena = TEMPLATES["arena@v1"]({ goal: "Compare solutions", seed: "seed-blind" });
    const w = await start(arena);
    w.finish("A"); w.finish("B"); await w.runner.drain();
    w.finish("judge"); await w.runner.drain();
    w.ev({ type: "action.answered", key: "no-win", actionId: "pick-q1", version: 1, choice: REJECT, text: "Neither" });
    expect(w.node("pick").status).toBe("failed");

    expect(reworkStatus(w.flow(), "pick")).toMatchObject({ kind: "unavailable" });
    expect(w.ev({ type: "node.rework", key: "rw-pick", nodeId: "pick" }).rejected).toMatch(/blind/i);
    expect(w.ev({ type: "node.retry", key: "retry-pick", nodeId: "pick" }).applied).toBe(true);
    expect(w.node("pick").status).toBe("needs_input");
  });
});

describe("rework cap (2 rounds per step)", () => {
  it("caps verifier rework at 2 rounds and chains round 2 from round 1", async () => {
    const w = await start(VERIFY_PLAN);
    w.finish("B1"); await w.runner.drain();
    completeWith(w, "V1", [{ id: "F-V1-1", claim: "Bug 1", sources: [], verdict: "rejected" }]);
    await w.runner.drain();

    // Round 1
    expect(w.ev({ type: "node.rework", key: "rw1", nodeId: "V1" }).applied).toBe(true);
    await w.runner.drain();
    w.finish("V1-fix-1"); await w.runner.drain();
    completeWith(w, "V1-recheck-1", [{ id: "F-R1-1", claim: "Bug 1 still fails on symlink", sources: [], verdict: "rejected" }]);
    await w.runner.drain();

    expect(reworkRounds(w.flow(), "V1")).toBe(1);
    expect(reworkStatus(w.flow(), "V1-recheck-1")).toMatchObject({
      kind: "ready",
      target: "V1",
      round: 2,
      max: 2,
      authorId: "V1-fix-1",
      verifierId: "V1-recheck-1",
    });

    // Round 2 chains from V1-fix-1 and V1-recheck-1
    expect(w.ev({ type: "node.rework", key: "rw2", nodeId: "V1-recheck-1" }).applied).toBe(true);
    await w.runner.drain();
    expect(w.node("V1-fix-2").spec).toMatchObject({ forkOf: "V1-fix-1", rework: { target: "V1", round: 2, role: "fix" } });
    expect(w.node("V1-recheck-2").spec).toMatchObject({ forkOf: "V1-recheck-1", needs: ["V1-fix-2"], rework: { target: "V1", round: 2, role: "recheck" } });

    w.finish("V1-fix-2"); await w.runner.drain();
    completeWith(w, "V1-recheck-2", [{ id: "F-R2-1", claim: "Still failing", sources: [], verdict: "rejected" }]);
    await w.runner.drain();

    // Round 3 is blocked by the 2-round cap
    expect(reworkRounds(w.flow(), "V1")).toBe(2);
    expect(reworkStatus(w.flow(), "V1-recheck-2")).toEqual({ kind: "capped", target: "V1", rounds: 2, max: 2 });
    expect(w.ev({ type: "node.rework", key: "rw3", nodeId: "V1-recheck-2" }).rejected).toMatch(/Rework limit reached \(2 of 2/);
  });

  it("caps gate rework at 2 rounds while keeping node.retry available", async () => {
    const w = await start(GATED_PLAN);
    w.finish("B1"); await w.runner.drain();
    w.finish("V1"); await w.runner.drain();

    // Reject 1 -> rework round 1
    w.ev({ type: "action.answered", key: "rej1", actionId: "G1-q1", version: 1, choice: REJECT, text: "Fix 1" });
    expect(w.ev({ type: "node.rework", key: "rw1", nodeId: "G1" }).applied).toBe(true);
    await w.runner.drain();
    w.finish("G1-fix-1"); await w.runner.drain();
    w.finish("G1-recheck-1"); await w.runner.drain();
    expect(w.node("G1").status).toBe("needs_input");

    // Reject 2 -> rework round 2
    w.ev({ type: "action.answered", key: "rej2", actionId: "G1-q2", version: 2, choice: REJECT, text: "Fix 2" });
    expect(reworkStatus(w.flow(), "G1")).toMatchObject({ kind: "ready", round: 2, max: 2, authorId: "G1-fix-1", verifierId: "G1-recheck-1" });
    expect(w.ev({ type: "node.rework", key: "rw2", nodeId: "G1" }).applied).toBe(true);
    await w.runner.drain();
    expect(w.node("G1-fix-2").spec.forkOf).toBe("G1-fix-1");
    expect(w.node("G1-recheck-2").spec.forkOf).toBe("G1-recheck-1");
    w.finish("G1-fix-2"); await w.runner.drain();
    w.finish("G1-recheck-2"); await w.runner.drain();
    expect(w.node("G1").status).toBe("needs_input");

    // Reject 3 -> rework capped at 2, but plain node.retry still reopens G1
    w.ev({ type: "action.answered", key: "rej3", actionId: "G1-q3", version: 3, choice: REJECT, text: "Fix 3" });
    expect(reworkStatus(w.flow(), "G1")).toEqual({ kind: "capped", target: "G1", rounds: 2, max: 2 });
    expect(w.ev({ type: "node.rework", key: "rw3", nodeId: "G1" }).rejected).toMatch(/Rework limit reached \(2 of 2/);
    expect(w.ev({ type: "node.retry", key: "retry3", nodeId: "G1" }).applied).toBe(true);
    expect(w.node("G1").status).toBe("needs_input");
  });
});
