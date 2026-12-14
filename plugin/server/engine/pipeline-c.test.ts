// Prototype C on the engine: a four-hour run on a fake clock, a restart mid-wait, and cleanup on every terminal path.
import { describe, expect, it } from "vitest";
import { holdsSlot, openBlockers } from "../../shared/domain";
import { RECHECK, STOP_RELEASE } from "./stops";
import { startC } from "./world";

type W = Awaited<ReturnType<typeof startC>>;
const step = async (w: W, min = 2) => { w.clock.advance(min); w.runner.tick(); await w.runner.drain(); };
const openOn = (w: W, nodeId: string) => Object.values(w.flow().actions).find((a) => a.nodeId === nodeId && a.status === "open")!;
const answer = (w: W, nodeId: string, choice: string, key: string) => { const a = openOn(w, nodeId); return w.ev({ type: "action.answered", key, actionId: a.id, version: a.version, choice, text: "" }); };
const checks = (w: W) => w.remote.checks.filter((c) => c.kind === "check");
const modelBusy = (w: W) => Object.values(w.flow().nodes).some((n) => holdsSlot(w.flow(), n));

/** Build and review done while the backfill holds the lease; the lease frees at minute 30; release approved; the run submitted. */
async function toRun(runMinutes = 240) {
  const w = await startC((sim) => sim.hold("eu-west", "nightly-backfill #4821", 30));
  w.finish("build"); await w.runner.drain();
  w.finish("review"); await w.runner.drain();
  while (w.node("watch").status !== "done") await step(w);
  expect(answer(w, "release", "Approve", "ok-release").applied).toBe(true);
  await w.runner.drain();
  const submittedAt = w.clock.t;
  const job = w.sim.submit("ingest-v2.4", "d1", "eu-west", { resource: "eu-west", minutes: runMinutes });
  await step(w);
  return { w, job, submittedAt };
}

/** No wait, no check in flight or queued, and an hour of ticks reaches the remote zero times. */
async function expectQuiet(w: W) {
  expect(w.flow().waits).toEqual({});
  expect(openBlockers(w.flow())).toEqual([]);
  expect(Object.values(w.flow().actions).filter((a) => a.status === "open")).toEqual([]);
  expect(w.store.outbox("pending", "dispatching").filter((r) => r.cmd.kind === "check")).toEqual([]);
  const before = w.remote.checks.length;
  for (let i = 0; i < 30; i++) await step(w);
  expect(w.remote.checks.length).toBe(before);
}

describe("prototype C on a fake clock", () => {
  it("a four-hour run: monitored every 2 min with no model turn active, then validated, published and reported", async () => {
    const { w, job, submittedAt } = await toRun();
    const runChecks = () => checks(w).filter((c) => c.kind === "check" && c.waitId === "run-wait").length;
    const t0 = w.clock.t, c0 = runChecks(), launches = w.remote.raw.launch;
    let minutesWithoutModel = 0;
    while (w.node("run").status !== "done") {
      await step(w);
      expect(modelBusy(w)).toBe(false); // waiting holds no model slot
      minutesWithoutModel += 2;
      expect(w.clock.t - t0).toBeLessThan(300);
    }
    expect(w.clock.t - submittedAt).toBeGreaterThanOrEqual(240); // a four-hour run
    expect(runChecks() - c0).toBe(minutesWithoutModel / 2); // one check per 2 min, none skipped, none doubled
    expect(w.remote.raw).toMatchObject({ launch: launches, send: 0 }); // monitoring started no model turn
    expect(w.node("validate").status).toBe("done");
    expect(answer(w, "publish", "Approve", "ok-publish").applied).toBe(true);
    await w.runner.drain();
    expect(w.node("report").status).toBe("running");
    w.finish("report"); await w.runner.drain();
    expect(w.flow().state).toBe("done");
    expect(w.sim.writes).toEqual(["hold eu-west", `submit ${job.key}`]); // only the test's Tesselo side wrote
    await expectQuiet(w);
  });

  it("restart mid-wait: checks resume on schedule; no launch, send or check is duplicated", async () => {
    const { w } = await toRun();
    for (let i = 0; i < 30; i++) await step(w); // an hour into the run
    const raw = { ...w.remote.raw };
    const due = w.flow().waits["run-wait"].nextCheckAt;
    w.restart();
    await w.runner.recover();
    expect(w.flow().waits["run-wait"].nextCheckAt).toBe(due); // state came back from the event log
    const n = checks(w).length;
    w.runner.tick(); await w.runner.drain();
    expect(checks(w).length).toBe(n); // not due yet: a restart does not trigger a burst
    for (let i = 0; i < 10; i++) await step(w);
    expect(checks(w).length).toBe(n + 10);
    const keys = checks(w).map((c) => c.opKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(w.remote.raw).toEqual(raw);
  });

  it("a crash during a check re-runs only that read-only check, once", async () => {
    const { w } = await toRun();
    w.clock.advance(2); w.runner.tick();
    const row = w.store.outbox("pending").find((r) => r.cmd.kind === "check")!;
    w.store.claim(row.opKey); // claimed, then the process dies before the answer
    w.restart();
    await w.runner.recover();
    const keys = checks(w).map((c) => c.opKey);
    expect(keys.filter((k) => k === row.opKey).length).toBe(1);
    expect(new Set(keys).size).toBe(keys.length);
    expect(w.flow().waits["run-wait"].inflight).toBeUndefined();
  });

  it("monitoring continues while the flow is paused and no model turn is active", async () => {
    const { w } = await toRun();
    w.ev({ type: "flow.paused", key: "p1" });
    const n = checks(w).length;
    for (let i = 0; i < 15; i++) { await step(w); expect(modelBusy(w)).toBe(false); }
    expect(checks(w).length).toBe(n + 15);
    expect(w.node("run").status).toBe("waiting");
  });
});

describe("cleanup on every terminal path", () => {
  it("done", async () => {
    const { w, job } = await toRun(30);
    w.sim.finish(job.id); await step(w);
    answer(w, "publish", "Approve", "ok-publish"); await w.runner.drain();
    w.finish("report"); await w.runner.drain();
    expect(w.flow().state).toBe("done");
    await expectQuiet(w);
  });

  it("failed: the run fails; nothing after it starts", async () => {
    const { w, job } = await toRun();
    w.sim.failRun(job.id); await step(w);
    expect(w.node("run").status).toBe("failed");
    expect(w.node("validate").status).toBe("blocked");
    await expectQuiet(w);
  });

  it("cancelled, with a check already queued: the queued check never reaches the remote", async () => {
    const { w } = await toRun();
    w.clock.advance(2); w.runner.tick(); // a check is queued, not yet run
    expect(w.store.outbox("pending").some((r) => r.cmd.kind === "check")).toBe(true);
    const n = w.remote.checks.length;
    w.ev({ type: "flow.cancelled", key: "c1" });
    await w.runner.drain();
    expect(w.remote.checks.length).toBe(n);
    expect(w.node("run")).toMatchObject({ status: "cancelled", reason: expect.stringMatching(/needs its own cancellation/) });
    await expectQuiet(w);
    expect(w.sim.writes.some((x) => x.startsWith("cancel"))).toBe(false); // remote cancellation is a separate action
  });

  it("paused, then cancelled", async () => {
    const { w } = await toRun();
    w.ev({ type: "flow.paused", key: "p1" });
    await step(w);
    w.ev({ type: "flow.cancelled", key: "c1" });
    await w.runner.drain();
    expect(w.flow().state).toBe("cancelled");
    await expectQuiet(w);
  });

  it("lease lost, then Cancel flow", async () => {
    const { w } = await toRun();
    w.sim.steal("eu-west", "manual-fix");
    await step(w);
    expect(openBlockers(w.flow()).length).toBe(1);
    w.ev({ type: "flow.cancelled", key: "c1" });
    await w.runner.drain();
    expect(w.flow().blockers["run-b1"]).toMatchObject({ cleared: "Flow cancelled" });
    await expectQuiet(w);
  });

  it("lease lost, then Stop the release", async () => {
    const { w } = await toRun();
    w.sim.steal("eu-west", "manual-fix");
    await step(w);
    expect(openBlockers(w.flow()).map((b) => b.kind)).toEqual(["lease_lost"]);
    const blocker = Object.values(w.flow().actions).find((a) => a.blocker && a.status === "open")!;
    w.ev({ type: "action.answered", key: "r1", actionId: blocker.id, version: blocker.version, choice: RECHECK, text: "" });
    await w.runner.drain();
    w.ev({ type: "action.answered", key: "s1", actionId: blocker.id, version: blocker.version, choice: STOP_RELEASE, text: "" });
    await w.runner.drain();
    expect(w.flow().state).toBe("done");
    await expectQuiet(w);
  });
});
