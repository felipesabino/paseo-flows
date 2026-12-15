import { execSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { seatRepoState } from "./seat-repo";

function tmpRepo() {
  const dir = mkdtempSync(join(tmpdir(), "seat-repo-"));
  const git = (...args: string[]) => execSync("git " + args.map((a) => `'${a}'`).join(" "), { cwd: dir, encoding: "utf-8" });
  git("init", "-b", "main");
  git("config", "user.email", "test@test");
  git("config", "user.name", "Test");
  writeFileSync(join(dir, "seed.txt"), "init");
  git("add", "seed.txt");
  git("commit", "-m", "init");
  return { dir, git };
}

describe("seatRepoState", () => {
  it("deliverable committed and tree clean", async () => {
    const { dir, git } = tmpRepo();
    writeFileSync(join(dir, "report.md"), "done");
    git("add", "report.md");
    git("commit", "-m", "add report");
    const r = await seatRepoState(dir, "report.md");
    expect(r).toEqual({ committed: true, clean: true });
  });

  it("deliverable not committed (untracked)", async () => {
    const { dir } = tmpRepo();
    writeFileSync(join(dir, "report.md"), "draft");
    const r = await seatRepoState(dir, "report.md");
    expect(r.committed).toBe(false);
    expect(r.detail).toMatch(/report\.md.*not committed/);
  });

  it("deliverable committed but tree dirty", async () => {
    const { dir, git } = tmpRepo();
    writeFileSync(join(dir, "report.md"), "done");
    git("add", "report.md");
    git("commit", "-m", "add report");
    writeFileSync(join(dir, "scratch.txt"), "tmp");
    const r = await seatRepoState(dir, "report.md");
    expect(r.committed).toBe(true);
    expect(r.clean).toBe(false);
    expect(r.detail).toMatch(/uncommitted/i);
  });
});
