import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Plan } from "../shared/domain";
import { PlanSchema } from "../shared/domain";
import { FlowsRuntime } from "./runtime";
import { TEMPLATES } from "../shared/templates";

let rt: FlowsRuntime | undefined;
afterEach(() => rt?.stop());

function setup() {
  const repo = mkdtempSync(join(tmpdir(), "flows-launch-"));
  mkdirSync(join(repo, ".paseo/flows/scripts"), { recursive: true });
  const p = join(repo, ".paseo/flows/scripts/wait-file");
  writeFileSync(p, "#!/bin/sh\nexit 75\n");
  chmodSync(p, 0o755);
  for (const a of [["init", "-q"], ["add", "."], ["-c", "user.email=t@e.org", "-c", "user.name=t", "commit", "-qm", "s"]]) execFileSync("git", a, { cwd: repo });
  rt = new FlowsRuntime(mkdtempSync(join(tmpdir(), "flows-rt-"))); // live mode, never attached: no agent is created
  rt.store.saveDraft({ id: "draft-0001", origin: { hostId: "h", workspaceId: "w", agentId: "o", cwd: repo }, goal: "g", status: "proposed", created: 0 });
  return repo;
}
const plan = (adapter: unknown): Plan => PlanSchema.parse({ version: 1, goal: "g", done: "d", maxActive: 1, nodes: [{ id: "W1", kind: "adapter", adapter, task: "Wait" }] });

describe("launching a plan with a script step", () => {
  it("pins the script's sha256 in the flow", async () => {
    setup();
    const r = await rt!.launch("draft-0001", plan({ script: "wait-file", sha256: "0".repeat(64) }));
    expect(r.rejected).toBeUndefined();
    const a = rt!.snapshot().flows[r.flowId!].nodes.W1.spec.adapter;
    expect(a).toMatchObject({ script: "wait-file", sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(typeof a === "object" && a.sha256).not.toBe("0".repeat(64)); // the server's hash, never the client's
  });
  it("refuses an untracked script, a missing one, and an old-style adapter name", async () => {
    const repo = setup();
    writeFileSync(join(repo, ".paseo/flows/scripts/new"), "#!/bin/sh\nexit 0\n");
    chmodSync(join(repo, ".paseo/flows/scripts/new"), 0o755);
    expect((await rt!.launch("draft-0001", plan({ script: "new" }))).rejected).toMatch(/not tracked by git/);
    expect((await rt!.launch("draft-0001", plan({ script: "gone" }))).rejected).toMatch(/does not exist/);
    expect((await rt!.launch("draft-0001", plan("currentJob"))).rejected).toMatch(/must name a script/);
    expect(Object.keys(rt!.snapshot().flows)).toEqual([]);
  });
});

describe("launch admission (step 5)", () => {
  it("refuses a plan that raises its own launch budget, and an isolated seat whose origin is not a git checkout", async () => {
    setup();
    const research = PlanSchema.parse({ version: 1, goal: "g", done: "d", maxActive: 1, launchBudget: 100, nodes: [{ id: "B1", kind: "seat", profile: "analyst", task: "t" }] });
    expect((await rt!.launch("draft-0001", research)).rejected).toMatch(/asks for 100 launches; the operator limit is 12/);
    rt!.store.saveDraft({ id: "draft-0002", origin: { hostId: "h", workspaceId: "w", agentId: "o", cwd: mkdtempSync(join(tmpdir(), "no-git-")) }, goal: "g", status: "proposed", created: 0 });
    expect((await rt!.launch("draft-0002", TEMPLATES["arena@v1"]({ goal: "g", seed: "s" }))).rejected).toMatch(/needs an isolated copy, which needs an origin with a git checkout/);
    expect(Object.keys(rt!.snapshot().flows)).toEqual([]);
  });

  it("admits isolated seats live when the origin is a git checkout: each gets its own worktree", async () => {
    setup();
    const r = await rt!.launch("draft-0001", TEMPLATES["arena@v1"]({ goal: "g", seed: "s" }));
    expect(r.rejected).toBeUndefined();
    expect(Object.keys(rt!.snapshot().flows)).toHaveLength(1);
  });
});
