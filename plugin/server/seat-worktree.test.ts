// Per-seat worktrees through the real PaseoAdapter, against a fake Paseo SDK that keeps workspaces and agents.
import type { PaseoApi } from "@getpaseo/client";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Command } from "../shared/domain";
import { TEMPLATES } from "../shared/templates";
import { Clock, created, PROFILES } from "./engine/fixtures";
import { Runner } from "./engine/runner";
import { PaseoAdapter } from "./paseo-adapter";
import { branchFor } from "../shared/templates";
import { Store } from "./store";

const ORIGIN = { hostId: "h1", workspaceId: "w-origin", agentId: "origin-agent", cwd: "/tmp/repo" };
type Ws = { id: string; metadata: Record<string, string>; branch: string; archived?: boolean; source: Record<string, unknown>; key?: string };

function fakePaseo() {
  const ws: Ws[] = [];
  const agents: { id: string; workspaceId: string; metadata: Record<string, string>; prompt: string }[] = [];
  const faults = { agentCreate: 0 };
  const paseo = {
    workspaces: {
      list: async () => ({ entries: ws.filter((w) => !w.archived) }),
      create: async (o: { source: Record<string, unknown>; metadata: Record<string, string>; idempotencyKey: string }) => {
        const w: Ws = { id: `ws-${ws.length + 1}`, metadata: o.metadata, branch: String(o.source.branchName), source: o.source, key: o.idempotencyKey };
        ws.push(w);
        return { id: w.id, directory: `/wt/${w.id}` };
      },
      archive: async (id: string) => { const w = ws.find((x) => x.id === id)!; if (w.archived) throw new Error("Workspace is archived"); w.archived = true; return { workspaceId: id, archivedAt: "now", error: null }; },
      ref: (workspaceId: string) => ({
        agents: {
          create: async (o: { metadata: Record<string, string>; prompt: string }) => {
            if (faults.agentCreate > 0) { faults.agentCreate -= 1; throw new Error("socket closed"); }
            const a = { id: `agent-${agents.length + 1}`, workspaceId, metadata: o.metadata, prompt: o.prompt };
            agents.push(a);
            return { id: a.id };
          },
        },
      }),
    },
    agents: { list: async () => ({ entries: agents.map((a) => ({ agent: { id: a.id, metadata: a.metadata } })) }) },
  };
  return { paseo: paseo as unknown as PaseoApi, ws, agents, faults };
}

function setup() {
  const store = new Store(join(mkdtempSync(join(tmpdir(), "flows-wt-")), "flows.db"));
  const fake = fakePaseo();
  const runner = new Runner(store, new PaseoAdapter(fake.paseo, (id) => store.state.flows[id]?.origin), new Clock().now);
  const ev = created("f1", TEMPLATES["arena@v1"]({ goal: "Fix sumFirst", seed: "s" }));
  runner.ingest({ ...ev, origin: ORIGIN } as typeof ev);
  return { store, runner, ...fake };
}
const launchCmd = (store: Store, id: string) => store.outbox("done", "pending", "dispatching", "uncertain").map((r) => r.cmd).find((c) => c.kind === "launch" && c.attemptId.startsWith(`${id}#`)) as Extract<Command, { kind: "launch" }>;

describe("per-seat worktrees (live adapter)", () => {
  it("each candidate gets its own worktree workspace from the origin checkout, and its agent runs there", async () => {
    const { store, runner, ws, agents } = setup();
    await runner.drain();
    expect(ws).toHaveLength(2);
    for (const [i, id] of ["A", "B"].entries()) {
      const cmd = launchCmd(store, id);
      expect(ws[i]).toMatchObject({ key: cmd.opKey, branch: branchFor(cmd.isolation!.key), metadata: { "flow.id": "f1", "flow.op": cmd.opKey } });
      expect(ws[i].source).toMatchObject({ kind: "worktree", cwd: "/tmp/repo", action: "branch-off" });
      expect(agents[i].workspaceId).toBe(ws[i].id);
    }
    expect(agents.some((a) => a.workspaceId === ORIGIN.workspaceId)).toBe(false);
    expect(agents[0].prompt.replace(/\n/g, " ")).toContain("own git worktree");
    expect(agents[0].prompt).toBe(agents[1].prompt); // identical briefs: the copy's path is not in the prompt
  });

  it("a crash between workspace create and agent create reuses the workspace: one copy, one agent", async () => {
    const { store, runner, ws, agents, faults } = setup();
    faults.agentCreate = 1; // the first agent create is lost after the workspace exists
    await runner.drain();
    expect(ws).toHaveLength(2);
    expect(agents).toHaveLength(2);
    expect(new Set(agents.map((a) => a.workspaceId))).toEqual(new Set(ws.map((w) => w.id)));
    expect(Object.values(store.state.flows.f1.attempts).every((a) => a.agentId)).toBe(true);
  });

  it("after a restart, inspect finds an isolated launch by its key", async () => {
    const { store, paseo } = setup();
    const adapter = new PaseoAdapter(paseo, (id) => store.state.flows[id]?.origin);
    const cmd = store.outbox("pending").map((r) => r.cmd).find((c) => c.kind === "launch")!;
    expect(await adapter.inspect(cmd)).toEqual({ found: false });
    const { agentId } = await adapter.launch(cmd as Extract<Command, { kind: "launch" }>);
    expect(await adapter.inspect(cmd)).toEqual({ found: true, agentId });
  });

  it("the verifier's worktree branches off the picked candidate's branch", async () => {
    const { store, paseo, ws } = setup();
    const adapter = new PaseoAdapter(paseo, (id) => store.state.flows[id]?.origin);
    await adapter.launch({ kind: "launch", opKey: "f1:verify#1:launch", flowId: "f1", attemptId: "verify#1", profile: PROFILES[0], brief: "b", metadata: {}, isolation: { access: "disposableTestCopy", key: "f1/verify#1", from: "f1/B#1" } });
    expect(ws[0].source).toMatchObject({ baseBranch: `refs/heads/${branchFor("f1/B#1")}`, branchName: branchFor("f1/verify#1") });
  });

  it("cleanup archives only this flow's seat workspaces, and a second cleanup is a no-op", async () => {
    const { store, runner, ws, paseo } = setup();
    await runner.drain();
    ws.push({ id: "ws-other", metadata: { "flow.id": "f2", "flow.op": "x" }, branch: "b", source: {} });
    const adapter = new PaseoAdapter(paseo, (id) => store.state.flows[id]?.origin);
    await adapter.cleanup({ kind: "cleanup", opKey: "f1:cleanup:2", flowId: "f1" });
    await adapter.cleanup({ kind: "cleanup", opKey: "f1:cleanup:2", flowId: "f1" });
    expect(ws.map((w) => `${w.id}:${!!w.archived}`)).toEqual(["ws-1:true", "ws-2:true", "ws-other:false"]);
  });

  it("refuses an isolated launch when the origin has no checkout directory", async () => {
    const { store, paseo } = setup();
    const adapter = new PaseoAdapter(paseo, () => ({ ...ORIGIN, cwd: undefined }));
    const cmd = store.outbox("pending").map((r) => r.cmd).find((c) => c.kind === "launch") as Extract<Command, { kind: "launch" }>;
    await expect(adapter.launch(cmd)).rejects.toThrow(/no checkout directory/);
  });
});
