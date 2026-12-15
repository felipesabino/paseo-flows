// Seat permissions through the real PaseoAdapter: the origin chat's mode becomes the seat's modeId, web seats skip web prompts.
import type { PaseoApi } from "@getpaseo/client";
import { describe, expect, it } from "vitest";
import type { Command } from "../shared/domain";
import { created, PROFILES, RESEARCH } from "./engine/fixtures";
import { emptyState, reduce } from "./engine/reduce";
import { PaseoAdapter } from "./paseo-adapter";

type Config = { provider: string; modeId?: string; toolPolicy: { preapproved: unknown[] } };

function fake(origin: () => { provider: string; currentModeId: string | null }) {
  const configs: Config[] = [];
  const paseo = {
    workspaces: { ref: () => ({ agents: { create: async (o: { config: Config }) => { configs.push(o.config); return { id: `agent-${configs.length}` }; } } }) },
    agents: { ref: () => ({ refresh: async () => ({ agent: origin() }) }) },
  };
  const adapter = new PaseoAdapter(paseo as unknown as PaseoApi, () => ({ workspaceId: "w1", agentId: "origin-agent" }));
  return { adapter, configs };
}
const launch = (profile: string): Extract<Command, { kind: "launch" }> =>
  ({ kind: "launch", opKey: `f1:${profile}`, flowId: "f1", attemptId: "B1#1", profile: PROFILES.find((p) => p.id === profile)!, brief: "b", metadata: {} });

describe("seat permission mode (live adapter)", () => {
  it("passes the mapped modeId and records the reason", async () => {
    const { adapter, configs } = fake(() => ({ provider: "claude", currentModeId: "bypassPermissions" }));
    expect(await adapter.launch(launch("analyst"))).toEqual({ agentId: "agent-1", mode: "Auto mode (from your chat: Bypass permissions, capped)" });
    await adapter.launch(launch("buyer"));
    expect(configs.map((c) => c.modeId)).toEqual(["auto", "auto-review"]);
  });

  it("a web seat pre-approves WebSearch and WebFetch; a report seat does not", async () => {
    const { adapter, configs } = fake(() => ({ provider: "claude", currentModeId: "auto" }));
    await adapter.launch(launch("analyst"));
    await adapter.launch(launch("lead"));
    expect(configs[0].toolPolicy.preapproved).toContainEqual({ kind: "tool", name: "WebSearch" });
    expect(configs[0].toolPolicy.preapproved).toContainEqual({ kind: "tool", name: "WebFetch" });
    expect(configs[1].toolPolicy.preapproved).not.toContainEqual({ kind: "tool", name: "WebSearch" });
  });

  it("an unreadable origin mode launches anyway, with no modeId", async () => {
    const { adapter, configs } = fake(() => { throw new Error("socket closed"); });
    expect(await adapter.launch(launch("analyst"))).toEqual({ agentId: "agent-1", mode: "provider default (your chat's mode is unknown)" });
    expect(configs[0]).not.toHaveProperty("modeId");
  });
});

describe("replay", () => {
  it("an old log whose attempt.launched has no mode still replays, and a new one records it", () => {
    let s = reduce(emptyState(), created("f1", RESEARCH)).state;
    const a1 = Object.values(s.flows.f1.attempts)[0];
    s = reduce(s, { type: "attempt.launched", key: "k1", flowId: "f1", at: 1, attemptId: a1.id, agentId: "ag-1" }).state;
    expect(s.flows.f1.attempts[a1.id]).toMatchObject({ agentId: "ag-1" });
    expect(s.flows.f1.attempts[a1.id].mode).toBeUndefined();
    const a2 = Object.values(s.flows.f1.attempts)[1];
    s = reduce(s, { type: "attempt.launched", key: "k2", flowId: "f1", at: 2, attemptId: a2.id, agentId: "ag-2", mode: "Auto-review (from your chat: Auto mode)" }).state;
    expect(s.flows.f1.attempts[a2.id].mode).toBe("Auto-review (from your chat: Auto mode)");
  });
});
