import { describe, expect, it } from "vitest";
import { Clock } from "./engine/fixtures";
import { startC } from "./engine/world";
import { scriptResult } from "./scripts";
import { RemoteJobSim } from "./remote-job-sim";

const RUN = ["submission=ingest-v2.4", "lease=eu-west", "env=eu-west"];
const read = (sim: RemoteJobSim, args: string[]) => { const r = sim.run(args); return scriptResult("job-status", r.code, r.line); };

describe("remote job simulator (read-only status script)", () => {
  it("a lease held by someone else is not yet; a free lease is done", () => {
    const c = new Clock();
    const sim = new RemoteJobSim(c.now);
    sim.hold("eu-west", "nightly-backfill #4821", 30);
    expect(read(sim, ["lease=eu-west"])).toMatchObject({ ok: true, remote: "running", exit: 75, output: "Lock held by nightly-backfill #4821", lease: { holder: "nightly-backfill #4821", mine: false } });
    c.advance(30);
    expect(read(sim, ["lease=eu-west"])).toMatchObject({ remote: "succeeded", exit: 0, lease: { holder: null, mine: false } });
  });

  it("a submission is correlated by key, waits for the lease, holds and renews it, reports the deployed revision and finishes", () => {
    const c = new Clock();
    const sim = new RemoteJobSim(c.now);
    expect(read(sim, RUN)).toMatchObject({ remote: "running", submission: { state: "missing" } });
    sim.hold("eu-west", "hotfix #9", 4);
    const job = sim.submit("ingest-v2.4", "d1", "eu-west", { resource: "eu-west", minutes: 240 });
    expect(read(sim, RUN)).toMatchObject({ remote: "running", submission: { state: "found", jobId: job.id }, lease: { holder: "hotfix #9", mine: false } });
    c.advance(4);
    expect(read(sim, RUN)).toMatchObject({ remote: "running", progress: 0, revision: "d1", lease: { holder: job.id, mine: true } });
    c.advance(120); // no read for 2 h: the run keeps renewing on its own
    const mid = read(sim, RUN);
    expect(mid).toMatchObject({ progress: 50, lease: { mine: true } });
    expect(mid.lease!.expiresAt).toBeGreaterThan(c.t);
    c.advance(120);
    expect(read(sim, RUN)).toMatchObject({ remote: "succeeded", exit: 0, lease: { holder: null, mine: false } });
  });

  it("faults: a stolen or expired lease, an unknown submission, failed data, an outage", () => {
    const c = new Clock();
    const sim = new RemoteJobSim(c.now);
    const job = sim.submit("ingest-v2.4", "d1", "eu-west", { resource: "eu-west", minutes: 60 });
    sim.steal("eu-west", "manual-fix");
    expect(read(sim, RUN).lease).toMatchObject({ holder: "manual-fix", mine: false });
    sim.release("eu-west");
    expect(read(sim, RUN).lease).toMatchObject({ holder: job.id, mine: true }); // the run takes its lease back
    sim.forget("ingest-v2.4");
    expect(read(sim, RUN)).toMatchObject({ remote: "running", submission: { state: "unknown" } });
    sim.forgotten.clear();
    sim.finish(job.id);
    sim.failData(job.id, "Row count −18% vs yesterday (tolerance ±5%)");
    expect(read(sim, ["submission=ingest-v2.4", "validate"])).toMatchObject({ remote: "failed", exit: 1, dataCheck: { ok: false }, reason: "Row count −18% vs yesterday (tolerance ±5%)" });
    sim.down = true;
    expect(() => sim.run(RUN)).toThrow(/unreachable/);
  });

  it("a lease that is not renewed expires after its TTL", () => {
    const c = new Clock();
    const sim = new RemoteJobSim(c.now);
    const job = sim.submit("k", "d1", "eu-west", { resource: "eu-west" });
    sim.stopRenewing("eu-west");
    expect(read(sim, ["submission=k", "lease=eu-west"]).lease).toMatchObject({ holder: job.id, mine: true });
    c.advance(10);
    expect(read(sim, ["submission=k", "lease=eu-west"]).lease).toMatchObject({ holder: null, mine: false });
  });

  it("a status line that starts with { must be valid, or the check is unknown, never success", () => {
    expect(scriptResult("s", 0, '{"message":"ok","lease":{"holder":"x","mine":true,"expires":"2026-12-14T10:00:00.000Z"}}')).toMatchObject({ ok: true, remote: "succeeded", output: "ok", lease: { holder: "x", mine: true, expiresAt: Date.parse("2026-12-14T10:00:00Z") / 60000 } });
    expect(scriptResult("s", 0, '{"message":"ok","extra":1}')).toMatchObject({ ok: false });
    expect(scriptResult("s", 0, "{not json")).toMatchObject({ ok: false, reason: expect.stringMatching(/Unknown is not success/) });
    expect(scriptResult("s", 0, "plain text")).toEqual({ ok: true, remote: "succeeded", exit: 0, output: "plain text" });
  });

  it("a pipeline wait reads the simulator and makes no write call", async () => {
    const w = await startC((sim) => sim.hold("eu-west", "nightly-backfill #4821", 3));
    expect(w.node("watch")).toMatchObject({ status: "waiting", reason: "Not yet: Lock held by nightly-backfill #4821. Next check in 2 min." });
    w.clock.advance(4); w.runner.tick(); await w.runner.drain();
    expect(w.node("watch")).toMatchObject({ status: "done", reason: "Exit 0 · eu-west lease is free" });
    expect(w.sim.writes).toEqual(["hold eu-west"]); // the test's own setup; Flows made none
  });
});
