// Stop rules: a lost lease, an unknown submission, a stale authorization or a failed data check blocks every further
// release action until a later check proves it cleared. The human decides in the Inbox; no choice clears a blocker.
import { describe, expect, it } from "vitest";
import { openBlockers } from "../../shared/domain";
import { RECHECK, STOP_RELEASE } from "./stops";
import { startC } from "./world";

type W = Awaited<ReturnType<typeof startC>>;
const step = async (w: W, min = 2) => { w.clock.advance(min); w.runner.tick(); await w.runner.drain(); };
const approve = (w: W, gate: string, key: string) => w.ev({ type: "action.answered", key, actionId: Object.values(w.flow().actions).find((a) => a.nodeId === gate && a.status === "open")!.id, version: Object.values(w.flow().actions).find((a) => a.nodeId === gate && a.status === "open")!.version, choice: "Approve", text: "" });
const blockerAction = (w: W) => Object.values(w.flow().actions).find((a) => a.blocker && a.status === "open");

/** Build and review done, release approved, the run submitted with `revision` and checked once under its lease. */
async function running(revision = "d1") {
  const w = await startC();
  w.finish("build"); await w.runner.drain();
  w.finish("review"); await w.runner.drain();
  expect(approve(w, "release", "ok-release").applied).toBe(true);
  await w.runner.drain();
  const job = w.sim.submit("ingest-v2.4", revision, "eu-west", { resource: "eu-west", minutes: 240 });
  await step(w);
  return { w, job };
}

describe("stop rules", () => {
  it("happy path: the run holds its lease and the release continues to validation", async () => {
    const { w, job } = await running();
    expect(w.node("run")).toMatchObject({ status: "waiting" });
    expect(w.flow().waits["run-wait"]).toMatchObject({ lease: { holder: job.id, mine: true }, submission: { state: "found" }, revision: "d1" });
    w.sim.finish(job.id); await step(w);
    expect(w.node("run").status).toBe("done");
    expect(w.node("validate")).toMatchObject({ status: "done", reason: expect.stringMatching(/Schema OK/) }); // checked at once
    expect(w.node("publish").status).toBe("needs_input");
    expect(openBlockers(w.flow())).toEqual([]);
  });

  it("a lost lease blocks the release: the gate is revoked, cannot be approved, and nothing downstream starts", async () => {
    const { w, job } = await running();
    w.sim.steal("eu-west", "manual-fix");
    await step(w);
    expect(openBlockers(w.flow())).toMatchObject([{ kind: "lease_lost", nodeId: "run" }]);
    expect(w.node("run")).toMatchObject({ status: "unknown", reason: expect.stringMatching(/^Lease lost at run: now held by manual-fix\..*Decide in the Inbox/) });
    expect(blockerAction(w)).toMatchObject({ nodeId: "run", options: [RECHECK, STOP_RELEASE] });
    expect(w.node("release")).toMatchObject({ status: "needs_input", reason: expect.stringMatching(/^Release blocked: Lease lost/) });
    expect(approve(w, "release", "try-1").rejected).toMatch(/^Release blocked: Lease lost/);
    // the run finishes while the lease is lost: not success, and validation does not start
    w.sim.finish(job.id); await step(w);
    expect(w.node("run").status).toBe("unknown");
    expect(w.node("validate").status).toBe("blocked");
    expect(w.remote.checks.filter((c) => c.kind === "check" && c.waitId === "validate-wait")).toEqual([]);
  });

  it("a recheck that proves the lease is ours again clears the blocker; the gate then needs a new approval", async () => {
    const { w } = await running();
    w.sim.steal("eu-west", "manual-fix");
    await step(w);
    const act = blockerAction(w)!;
    expect(w.ev({ type: "action.answered", key: "recheck-1", actionId: act.id, version: act.version, choice: RECHECK, text: "" }).applied).toBe(true);
    expect(blockerAction(w)?.id).toBe(act.id); // a recheck alone clears nothing
    w.sim.release("eu-west"); // manual-fix lets go; the run takes the lease back
    await step(w);
    expect(openBlockers(w.flow())).toEqual([]);
    expect(w.flow().blockers[act.blocker!]).toMatchObject({ cleared: expect.stringMatching(/^Cleared by the check at/) });
    expect(w.node("run").status).toBe("waiting");
    expect(w.node("release")).toMatchObject({ status: "needs_input", reason: "Your authorization is required." });
    expect(approve(w, "release", "ok-again").applied).toBe(true);
  });

  it("an expired lease is lost too", async () => {
    const { w } = await running();
    w.sim.stopRenewing("eu-west");
    await step(w, 12);
    expect(openBlockers(w.flow())).toMatchObject([{ kind: "lease_lost" }]);
  });

  it("an unknown submission blocks the release and never counts as done, even when the run ends", async () => {
    const { w, job } = await running();
    w.sim.forget("ingest-v2.4");
    w.sim.finish(job.id);
    await step(w);
    expect(openBlockers(w.flow())).toMatchObject([{ kind: "unknown_submission", nodeId: "run" }]);
    expect(w.node("run")).toMatchObject({ status: "unknown", reason: expect.stringMatching(/^Unknown submission at run/) });
    expect(w.node("validate").status).toBe("blocked");
    w.sim.forgotten.clear();
    await step(w);
    expect(openBlockers(w.flow())).toEqual([]);
    expect(w.node("run").status).toBe("done");
    expect(w.node("validate").status).toBe("blocked"); // the release gate was revoked
    expect(w.node("validate").reason).toBe("Waits for release to be approved again.");
  });

  it("a deployed revision you did not authorize is a stale authorization", async () => {
    const { w } = await running("d9");
    expect(openBlockers(w.flow())).toMatchObject([{ kind: "stale_permission", nodeId: "run", expect: ["d1"] }]);
    expect(w.node("run").reason).toMatch(/^Stale authorization at run: eu-west runs d9; you authorized d1\./);
    expect(approve(w, "release", "try-1").rejected).toMatch(/^Release blocked: Stale authorization/);
    w.sim.revisions.set("eu-west", "d1");
    await step(w);
    expect(openBlockers(w.flow())).toEqual([]);
  });

  it("a gate approval answered on an old version is refused (existing rule, kept)", async () => {
    const { w } = await running("d9");
    expect(w.ev({ type: "action.answered", key: "old", actionId: "release-q1", version: 1, choice: "Approve", text: "" }).rejected).toMatch(/outdated/);
  });

  it("a failed data check fails the step, blocks the release, and a recheck that passes clears it", async () => {
    const { w, job } = await running();
    w.sim.failData(job.id, "Row count −18% vs yesterday (tolerance ±5%)");
    w.sim.finish(job.id); await step(w); // the run ends; validation starts and is checked at once
    expect(w.node("validate")).toMatchObject({ status: "failed", reason: "Exit 1 · Row count −18% vs yesterday (tolerance ±5%)" });
    expect(openBlockers(w.flow())).toMatchObject([{ kind: "data_check_failed", nodeId: "validate" }]);
    expect(w.node("publish").status).toBe("blocked");
    const act = blockerAction(w)!;
    w.sim.badData.clear();
    w.ev({ type: "action.answered", key: "recheck-v", actionId: act.id, version: act.version, choice: RECHECK, text: "" });
    await w.runner.drain();
    expect(w.node("validate").status).toBe("done");
    expect(openBlockers(w.flow())).toEqual([]);
    expect(w.node("publish").status).toBe("needs_input");
  });

  it("Stop the release cancels every release step not yet done and closes the blockers; monitoring before the gate is untouched", async () => {
    const { w } = await running();
    w.sim.steal("eu-west", "manual-fix");
    await step(w);
    const act = blockerAction(w)!;
    w.ev({ type: "action.answered", key: "stop-1", actionId: act.id, version: act.version, choice: STOP_RELEASE, text: "" });
    for (const id of ["release", "run", "validate", "publish", "report"]) expect(w.node(id)).toMatchObject({ status: "cancelled", reason: expect.stringMatching(/^You stopped the release: Lease lost/) });
    expect(w.flow().waits).toEqual({});
    expect(openBlockers(w.flow())).toEqual([]);
    expect(Object.values(w.flow().actions).filter((a) => a.status === "open")).toEqual([]);
    expect(w.flow().state).toBe("done");
  });

  it("a free-text answer or an unknown choice never clears a blocker", async () => {
    const { w } = await running();
    w.sim.steal("eu-west", "manual-fix");
    await step(w);
    const act = blockerAction(w)!;
    expect(w.ev({ type: "action.answered", key: "x", actionId: act.id, version: act.version, text: "looks fine, continue" }).rejected).toBe(`Choose ${RECHECK} or ${STOP_RELEASE}.`);
    expect(openBlockers(w.flow()).length).toBe(1);
  });
});
