import { describe, expect, it } from "vitest";
import { openPermissions } from "../../shared/domain";
import { start } from "./world";

/** A seat's session asks for a tool permission (the host's agent.permission.before hook or the reconcile poll). */
async function asking(requestId = "r1") {
  const w = await start();
  const agentId = w.agentOf("B1");
  w.remote.pending.add(`${agentId}:${requestId}`);
  w.ev({ type: "permission.requested", key: `perm:${agentId}:${requestId}`, agentId, requestId, tool: "Bash", summary: "wc -l notes.txt" });
  const act = () => Object.values(w.flow().actions).find((a) => a.permission?.requestId === requestId)!;
  const answer = (behavior: "allow" | "deny", message?: string) => w.ev({ type: "permission.answered", key: `k-${behavior}-${requestId}-${act().version}`, actionId: act().id, version: act().version, behavior, message });
  const elsewhere = () => { w.remote.pending.delete(`${agentId}:${requestId}`); return w.ev({ type: "permission.resolved", key: `perm:${agentId}:${requestId}:resolved`, agentId, requestId, behavior: "allow", by: "elsewhere" }); };
  return { w, agentId, act, answer, elsewhere };
}

describe("tool permissions", () => {
  it("shows a pending permission as an open Allow/Deny action and keeps the seat's slot", async () => {
    const { w, act } = await asking();
    expect(w.node("B1")).toMatchObject({ status: "needs_input", reason: expect.stringContaining("Waiting for permission: Bash · wc -l notes.txt") });
    expect(act()).toMatchObject({ status: "open", options: ["Allow", "Deny"], permission: { tool: "Bash" } });
    await w.runner.drain();
    expect(w.node("B3").status).toBe("ready"); // max 2: B1 still holds its slot while it waits
  });

  it("Allow in Flows responds once through the adapter, then the seat runs again", async () => {
    const { w, act, answer } = await asking();
    expect(answer("allow").applied).toBe(true);
    expect(answer("allow").applied).toBe(false); // the request is closed: a second click is refused
    await w.runner.drain();
    await w.runner.drain();
    expect(w.remote.raw.permit).toBe(1);
    expect(w.remote.permits).toEqual([{ requestId: "r1", behavior: "allow", message: undefined }]);
    expect(w.node("B1").status).toBe("running");
    expect(act()).toMatchObject({ status: "answered", resolution: "Allowed in Flows" });
  });

  it("Deny carries the note to the agent", async () => {
    const { w, answer } = await asking();
    answer("deny", "Do not write outside the scratch folder.");
    await w.runner.drain();
    expect(w.remote.permits).toEqual([{ requestId: "r1", behavior: "deny", message: "Do not write outside the scratch folder." }]);
    expect(w.node("B1").status).toBe("running");
  });

  it("a permission resolved in the Paseo chat closes the Flows action and nothing responds", async () => {
    const { w, act, answer, elsewhere } = await asking();
    elsewhere();
    expect(act()).toMatchObject({ status: "answered", resolution: "Allowed in Paseo" });
    expect(w.node("B1").status).toBe("running");
    expect(answer("deny").rejected).toMatch(/already resolved/);
    await w.runner.drain();
    expect(w.remote.raw.permit).toBe(0);
  });

  it("resolved elsewhere after the Flows answer but before the drain: the adapter skips it, no double response", async () => {
    const { w, answer, elsewhere } = await asking();
    answer("allow");
    elsewhere(); // same event key as the runner's result: the later one is a duplicate
    await w.runner.drain();
    expect(w.remote.permits).toEqual([]);
    expect(w.store.outbox("pending", "dispatching")).toEqual([]);
  });

  it("a crash while answering is settled by inspection after restart: exactly one response", async () => {
    for (const applied of [true, false]) {
      const { w, agentId, answer } = await asking();
      answer("allow");
      w.store.claim(w.store.outbox("pending")[0].opKey); // the process died mid-call: the row stays dispatching
      if (applied) { w.remote.pending.delete(`${agentId}:r1`); w.remote.permits.push({ requestId: "r1", behavior: "allow", message: undefined }); }
      w.restart();
      await w.runner.recover();
      expect(w.remote.permits).toHaveLength(1);
      expect(w.store.outbox("pending", "dispatching", "uncertain")).toEqual([]);
      expect(w.node("B1").status).toBe("running");
    }
  });

  it("a definite refusal reopens the request as a new version", async () => {
    const { w, act, answer } = await asking();
    w.remote.faults.set("permit", "definite");
    answer("allow");
    await w.runner.drain();
    expect(act()).toMatchObject({ status: "open", version: 2 });
    expect(w.node("B1").reason).toMatch(/did not reach the agent/);
    answer("allow");
    await w.runner.drain();
    expect(w.remote.permits).toHaveLength(1);
  });

  it("the turn ending while a permission is open still records the report and closes the request", async () => {
    const { w, act } = await asking();
    w.finish("B1");
    expect(w.node("B1").status).toBe("done");
    expect(act()).toMatchObject({ status: "superseded" });
  });

  it("two parallel requests: the seat runs again only when both are answered; a repeated request is ignored", async () => {
    const { w, agentId, answer } = await asking("r1");
    w.remote.pending.add(`${agentId}:r2`);
    w.ev({ type: "permission.requested", key: `perm:${agentId}:r2`, agentId, requestId: "r2", tool: "Write", summary: "a.txt" });
    w.ev({ type: "permission.requested", key: `poll:${agentId}:r2`, agentId, requestId: "r2", tool: "Write", summary: "a.txt" });
    expect(openPermissions(w.flow(), "B1")).toHaveLength(2);
    answer("allow");
    expect(w.node("B1").status).toBe("needs_input");
    const r2 = openPermissions(w.flow(), "B1")[0];
    w.ev({ type: "permission.answered", key: "k-r2", actionId: r2.id, version: r2.version, behavior: "allow" });
    expect(w.node("B1").status).toBe("running");
  });

  it("usage per attempt sums into the seat and the flow; cost counts only priced turns", async () => {
    const w = await start();
    const a1 = w.agentOf("B1"), a2 = w.agentOf("B2");
    w.ev({ type: "turn.asked", key: `turn:${a1}:t1`, agentId: a1, turnId: "t1", question: "q?", options: [], multi: false, usage: { inputTokens: 100, outputTokens: 20, costUsd: 0.01 } });
    w.ev({ type: "turn.completed", key: `turn:${a2}:t1`, agentId: a2, turnId: "t1", outcome: "failed", error: "x", usage: { inputTokens: 50, cachedInputTokens: 5, outputTokens: 10 } });
    const f = w.flow();
    expect(f.attempts[f.nodes.B1.attempts[0]].usage).toMatchObject({ inputTokens: 100, outputTokens: 20, turns: 1, pricedTurns: 1 });
    expect(f.nodes.B2.usage).toMatchObject({ inputTokens: 50, cachedInputTokens: 5, pricedTurns: 0 });
    expect(f.usage).toEqual({ inputTokens: 150, cachedInputTokens: 5, outputTokens: 30, costUsd: 0.01, turns: 2, pricedTurns: 1 });
  });
});
