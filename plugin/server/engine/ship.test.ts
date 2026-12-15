import { describe, expect, it } from "vitest";
import type { PlanInput } from "../../shared/domain";
import { SHIP_SCRIPT } from "../../shared/templates";
import { start } from "./world";

const SHA = "b".repeat(64);
const SHIP: PlanInput = {
  version: 1, goal: "Ship the change", done: "PR merged. Pull main in the plugin checkout, then reload.", maxActive: 1,
  nodes: [
    { id: "accept", kind: "seat", profile: "builder", task: "Verify the change" },
    { id: "ship", kind: "adapter", adapter: { script: SHIP_SCRIPT, args: ["accept", "main"], sha256: SHA }, task: "Push, open PR, merge when CI is green", needs: ["accept"], required: true },
  ],
};

describe("ship step", () => {
  it("merges, then auto-deletes seat branches", async () => {
    const w = await start(SHIP);
    expect(w.node("accept").status).toBe("running");

    w.remote.branches.add("flows/f1/accept-1");
    w.remote.script.push({ ok: true, remote: "succeeded", exit: 0, output: "#1 merged. Pull main in the plugin checkout, then reload." });
    w.finish("accept");
    await w.runner.drain();

    expect(w.node("ship").status).toBe("done");
    expect(w.node("ship").reason).toBe("Exit 0 · #1 merged. Pull main in the plugin checkout, then reload.");
    expect(w.flow().state).toBe("done");
    expect(w.flow().branches?.status).toBe("deleted");
    expect(w.remote.branches.size).toBe(0);

    const done = w.store.outbox("done").map((r) => r.cmd.kind);
    const cleanupIdx = done.indexOf("cleanup");
    const deleteIdx = done.indexOf("delete_branches");
    expect(cleanupIdx).toBeGreaterThanOrEqual(0);
    expect(deleteIdx).toBeGreaterThan(cleanupIdx);
  });

  it("stops when CI checks are red", async () => {
    const w = await start(SHIP);
    w.remote.branches.add("flows/f1/accept-1");
    w.remote.script.push({ ok: true, remote: "failed", exit: 1, output: "#1 CI checks are red", reason: "#1 CI checks are red" });
    w.finish("accept");
    await w.runner.drain();

    expect(w.node("ship").status).toBe("failed");
    expect(w.node("ship").reason).toMatch(/CI checks are red/);
    expect(w.store.outbox("pending", "done").some((r) => r.cmd.kind === "delete_branches")).toBe(false);
    expect(w.remote.branches.has("flows/f1/accept-1")).toBe(true);
  });

  it("stops on a merge conflict", async () => {
    const w = await start(SHIP);
    w.remote.branches.add("flows/f1/accept-1");
    w.remote.script.push({ ok: true, remote: "failed", exit: 1, output: "#1 has a merge conflict", reason: "#1 has a merge conflict" });
    w.finish("accept");
    await w.runner.drain();

    expect(w.node("ship").status).toBe("failed");
    expect(w.node("ship").reason).toMatch(/merge conflict/);
    expect(w.store.outbox("pending", "done").some((r) => r.cmd.kind === "delete_branches")).toBe(false);
    expect(w.remote.branches.has("flows/f1/accept-1")).toBe(true);
  });

  it("does not start when the acceptance seat fails (predicateMet: false)", async () => {
    const w = await start(SHIP);
    w.ev({
      type: "turn.completed", key: "turn:a:t1", agentId: w.agentOf("accept"), turnId: "t1",
      outcome: "completed", artifact: { uri: "report://accept", digest: "d1", rev: 1 }, predicateMet: false,
    });
    await w.runner.drain();

    expect(w.node("accept").status).toBe("failed");
    expect(w.node("accept").reason).toMatch(/done predicate/);
    expect(w.node("ship").status).toBe("blocked");
    expect(w.node("ship").reason).toMatch(/required step before ship failed/);
    expect(w.remote.checks.length).toBe(0);
  });
});
