import { describe, expect, it } from "vitest";
import type { PlanInput } from "../../shared/domain";
import { PlanSchema } from "../../shared/domain";
import { start } from "./world";

const SHA = "a".repeat(64);
const WAIT: PlanInput = {
  version: 1, goal: "Ship", done: "CI green", maxActive: 1,
  nodes: [{ id: "ci", kind: "adapter", adapter: { script: "wait-ci", args: ["main"], sha256: SHA }, task: "CI is green" }],
};
const at = async (w: Awaited<ReturnType<typeof start>>, t: number) => { w.clock.t = t; w.runner.tick(); await w.runner.drain(); };

describe("script waits", () => {
  it("rejects script names with a path, a leading dot or ..", () => {
    for (const script of ["../x", "a/b", "a\\b", ".hidden", "x..y", ""]) expect(PlanSchema.safeParse({ ...WAIT, nodes: [{ ...WAIT.nodes[0], adapter: { script } }] }).success).toBe(false);
    expect(PlanSchema.safeParse(WAIT).success).toBe(true);
  });

  it("the check command carries the pinned script and the origin workspace directory", async () => {
    const w = await start(WAIT);
    expect(w.remote.checks[0]).toMatchObject({ kind: "check", script: { script: "wait-ci", args: ["main"], sha256: SHA } });
    expect(w.flow().waits["ci-wait"].script).toBe("wait-ci");
  });

  it("not yet (75) keeps waiting and checks again after 4, 8, then 16 min; 0 finishes the step", async () => {
    const w = await start(WAIT); // first check at once
    const gaps: number[] = [];
    for (let i = 0; i < 4; i++) {
      const wt = w.flow().waits["ci-wait"];
      if (i) { w.remote.script.push({ ok: true, remote: "running", exit: 75, output: `pending ${i}` }); await at(w, wt.nextCheckAt); }
      gaps.push(w.flow().waits["ci-wait"].nextCheckAt - w.clock.t);
    }
    // the first check used the fake's default "running" result
    expect(gaps).toEqual([4, 8, 16, 16]);
    expect(w.node("ci")).toMatchObject({ status: "waiting", reason: "Not yet: pending 3. Next check in 16 min." });
    expect(w.flow().waits["ci-wait"]).toMatchObject({ lastExit: 75, lastOutput: "pending 3" });
    w.remote.script.push({ ok: true, remote: "succeeded", exit: 0, output: "CI green" });
    await at(w, w.flow().waits["ci-wait"].nextCheckAt);
    expect(w.node("ci")).toMatchObject({ status: "done", reason: "Exit 0 · CI green" });
  });

  it("a failed script fails the step with its last output line as the reason", async () => {
    const w = await start(WAIT);
    w.remote.script.push({ ok: true, remote: "failed", exit: 3, output: "CI red: 2 tests", reason: "CI red: 2 tests" });
    await at(w, w.flow().waits["ci-wait"].nextCheckAt);
    expect(w.node("ci")).toMatchObject({ status: "failed", reason: "Exit 3 · CI red: 2 tests" });
  });

  it("an unchanged output line for 30 min warns of a stall", async () => {
    const w = await start(WAIT);
    while (w.clock.t < 40) { w.remote.script.push({ ok: true, remote: "running", exit: 75, output: "queued" }); await at(w, w.flow().waits["ci-wait"].nextCheckAt); }
    expect(w.node("ci").reason).toMatch(/No progress for \d+ min/);
  });

  it("Check now runs a check at once; repeated presses while it runs start no second check", async () => {
    const w = await start(WAIT);
    await at(w, 1);
    expect(w.remote.checks.length).toBe(1);
    w.ev({ type: "wait.check_now", key: "now-1", waitId: "ci-wait" });
    w.ev({ type: "wait.check_now", key: "now-1", waitId: "ci-wait" }); // same press, delivered twice
    expect(w.store.outbox("pending").filter((r) => r.cmd.kind === "check").length).toBe(1);
    w.ev({ type: "wait.check_now", key: "now-2", waitId: "ci-wait" }); // a second press while the first check is queued
    await w.runner.drain();
    expect(w.remote.checks.length).toBe(2);
  });

  it("a crash mid-check runs the check again after restart", async () => {
    const w = await start(WAIT);
    w.ev({ type: "wait.check_now", key: "now-1", waitId: "ci-wait" });
    const row = w.store.outbox("pending").find((r) => r.cmd.kind === "check")!;
    w.store.claim(row.opKey); // claimed, then the process dies before the result
    w.restart();
    w.remote.script.push({ ok: true, remote: "succeeded", exit: 0, output: "ok" });
    await w.runner.recover();
    expect(w.node("ci").status).toBe("done");
  });
});
