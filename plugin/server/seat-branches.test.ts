// Issue 31: "Delete seat branches" on a finished flow. Git part in a temp repo; engine part on fakes.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Command } from "../shared/domain";
import { TEMPLATES } from "../shared/templates";
import { DefiniteFailure } from "./engine/runner";
import { start } from "./engine/world";
import { deleteSeatBranches } from "./seat-branches";

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "flows-branches-"));
  const git = (...a: string[]) => execFileSync("git", a, { cwd: dir, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } }).toString();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "op@example.test"); git("config", "user.name", "Operator");
  writeFileSync(join(dir, "a.txt"), "a\n");
  git("add", "."); git("commit", "-qm", "base");
  for (const b of ["flows/flow-x/A-1", "flows/flow-x/B-1", "flows/flow-xy/A-1", "feature/keep"]) git("branch", b);
  const branches = () => git("branch", "--format=%(refname:short)").split("\n").filter(Boolean).sort();
  return { dir, git, branches };
}
const MINE = ["flows/flow-x/A-1", "flows/flow-x/B-1"];

describe("deleteSeatBranches in a git repo", () => {
  it("deletes only this flow's listed branches, and a second run is a no-op", async () => {
    const { dir, branches } = repo();
    // A name outside flows/flow-x/ is ignored even if listed: flow-xy shares the prefix text, not the folder.
    expect(await deleteSeatBranches(dir, "flow-x", [...MINE, "flows/flow-xy/A-1", "feature/keep"])).toEqual({ deleted: MINE });
    expect(branches()).toEqual(["feature/keep", "flows/flow-xy/A-1", "main"]);
    expect(await deleteSeatBranches(dir, "flow-x", MINE)).toEqual({ deleted: [] });
  });

  it("refuses and deletes nothing while a seat copy is checked out; a removed copy folder no longer blocks", async () => {
    const { dir, git, branches } = repo();
    const wt = join(mkdtempSync(join(tmpdir(), "flows-wt-")), "A-1");
    git("worktree", "add", "-q", wt, "flows/flow-x/A-1");
    await expect(deleteSeatBranches(dir, "flow-x", MINE)).rejects.toBeInstanceOf(DefiniteFailure);
    expect(branches()).toContain("flows/flow-x/B-1");
    rmSync(wt, { recursive: true, force: true }); // what archiving a Paseo worktree workspace does
    expect(await deleteSeatBranches(dir, "flow-x", MINE)).toEqual({ deleted: MINE });
  });
});

describe("Delete seat branches in the engine", () => {
  const arena = () => TEMPLATES["arena@v1"]({ goal: "Fix sumFirst", seed: "draft-1" });

  it("is refused before the flow ends, then deletes exactly the listed branches once", async () => {
    const w = await start(arena());
    expect(w.ev({ type: "branches.delete_requested", key: "k-del-1" }).rejected).toMatch(/Finish or cancel/);
    w.ev({ type: "flow.cancelled", key: "k-cancel" });
    w.remote.branches = new Set(["flows/f1/A-1", "flows/f1/B-1"]);
    w.ev({ type: "branches.delete_requested", key: "k-del-2" });
    expect(w.flow().branches).toMatchObject({ status: "deleting", list: ["flows/f1/A-1", "flows/f1/B-1"], opKey: "f1:delete-branches:1" });
    await w.runner.drain();
    expect(w.flow().branches).toMatchObject({ status: "deleted", deleted: ["flows/f1/A-1", "flows/f1/B-1"] });
    expect(w.ev({ type: "branches.delete_requested", key: "k-del-2" }).duplicate).toBe(true); // same user action key
  });

  it("a refusal shows why; a later request runs under a new key", async () => {
    const w = await start(arena());
    w.ev({ type: "flow.cancelled", key: "k-cancel" });
    w.remote.branches = new Set(["flows/f1/A-1", "flows/f1/B-1"]);
    w.remote.checkedOut.add("flows/f1/A-1");
    w.ev({ type: "branches.delete_requested", key: "k-del-1" });
    await w.runner.drain();
    expect(w.flow().branches).toMatchObject({ status: "refused", detail: expect.stringContaining("still open") });
    expect(w.remote.branches.size).toBe(2);
    w.remote.checkedOut.clear();
    w.ev({ type: "branches.delete_requested", key: "k-del-2" });
    await w.runner.drain();
    expect(w.flow().branches).toMatchObject({ status: "deleted", opKey: "f1:delete-branches:2" });
    expect(w.store.outbox("done").filter((r) => (r.cmd as Command).kind === "delete_branches").map((r) => r.opKey)).toEqual(["f1:delete-branches:1", "f1:delete-branches:2"]);
    expect(w.remote.branches.size).toBe(0);
  });

  it("a crash mid-delete re-runs the same idempotent op after restart", async () => {
    const w = await start(arena());
    w.ev({ type: "flow.cancelled", key: "k-cancel" });
    w.remote.branches = new Set(["flows/f1/A-1", "flows/f1/B-1"]);
    w.ev({ type: "branches.delete_requested", key: "k-del-1" });
    w.store.claim("f1:delete-branches:1"); // dispatching when the process died
    w.restart();
    await w.runner.recover();
    expect(w.flow().branches).toMatchObject({ status: "deleted" });
    expect(w.remote.branches.size).toBe(0);
  });
});
