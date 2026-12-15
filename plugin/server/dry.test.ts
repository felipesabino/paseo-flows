import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type EngineEvent, openBlockers } from "../shared/domain";
import { DEMO_PLANS, DryAdapter } from "./dry";
import { Clock, ORIGIN, PROFILES } from "./engine/fixtures";
import { Runner } from "./engine/runner";
import { Store } from "./store";

describe("dry run pipeline demo on the remote job simulator", () => {
  it("frees the lease, submits the approved revision on its own, and plays a lost lease", async () => {
    const clock = new Clock();
    const store = new Store(join(mkdtempSync(join(tmpdir(), "flows-dry-")), "flows.db"));
    const dry = new DryAdapter(clock.now, (id) => store.state.flows[id]);
    const runner = new Runner(store, dry, clock.now);
    const at = () => clock.t;
    runner.ingest({ type: "flow.created", key: "f:c", flowId: "f", at: at(), origin: ORIGIN, plan: DEMO_PLANS.pipeline("Release"), contextHash: "x", profiles: PROFILES } as EngineEvent);
    await runner.drain();
    const f = () => store.state.flows.f;
    expect(f().nodes.watch.reason).toMatch(/Lock held by nightly-backfill #4821/);
    const finish = (n: string) => { const a = f().attempts[f().nodes[n].attempts[0]]; runner.ingest({ type: "turn.completed", key: `t:${n}`, flowId: "f", agentId: a.agentId!, turnId: "t", outcome: "completed", artifact: { uri: n, digest: `sha256:${n}`, rev: 1 }, predicateMet: true } as EngineEvent); };
    finish("build"); await runner.drain(); finish("review"); await runner.drain();
    dry.apply("f", "free_lease");
    runner.ingest({ type: "wait.check_now", key: "now1", flowId: "f", waitId: "watch-wait" } as EngineEvent); await runner.drain();
    expect(f().nodes.release.status).toBe("needs_input");
    runner.ingest({ type: "action.answered", key: "ok", flowId: "f", actionId: "release-q1", version: 1, choice: "Approve", text: "" } as EngineEvent); await runner.drain();
    expect(f().waits["run-wait"]).toMatchObject({ submission: { state: "found" }, lease: { mine: true }, revision: "sha256:build" });
    dry.apply("f", "lose_lease");
    clock.advance(2); runner.tick(); await runner.drain();
    expect(openBlockers(f()).map((b) => b.kind)).toEqual(["lease_lost"]);
    store.close();
  });
});
