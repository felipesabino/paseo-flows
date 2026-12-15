// Issue 30: the judge must not learn a candidate's model from commit trailers, authors or the candidate's own text.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Command } from "../shared/domain";
import { hideModel, TEMPLATES } from "../shared/templates";
import { blindDiff, blindDiffSection } from "./blind-diff";
import { start } from "./engine/world";
import { COPY_RULES } from "./paseo-adapter";
import { branchFor } from "../shared/templates";

const MODEL = /claude|codex|anthropic|openai|haiku|co-authored|noreply@/i;

/** A repo whose candidate branch has a commit authored and co-signed by a named model. */
function repo() {
  const dir = mkdtempSync(join(tmpdir(), "flows-blind-"));
  const git = (...a: string[]) => execFileSync("git", a, { cwd: dir, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } }).toString();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "op@example.test"); git("config", "user.name", "Operator");
  writeFileSync(join(dir, "sum.js"), "for (let i = 0; i < n - 1; i++) total += list[i];\n");
  git("add", "."); git("commit", "-qm", "base");
  git("checkout", "-qb", "flows/f1/A-1");
  writeFileSync(join(dir, "sum.js"), "for (let i = 0; i < n; i++) total += list[i];\n");
  git("-c", "user.name=Claude Haiku", "-c", "user.email=noreply@anthropic.com", "commit", "-qam", "Fix off-by-one\n\nCo-Authored-By: Claude Haiku <noreply@anthropic.com>");
  git("checkout", "-q", "main");
  return { dir, git };
}

describe("judge view of blind candidates", () => {
  it("the diff Flows builds has the change but no message, author or trailer", async () => {
    const { dir, git } = repo();
    expect(git("log", "-1", "--format=%an %B", "flows/f1/A-1")).toMatch(MODEL); // the leak is real in git
    const d = await blindDiff(dir, "flows/f1/A-1");
    expect(d).toContain("+for (let i = 0; i < n; i++)");
    expect(d).not.toMatch(MODEL);
    expect(d).not.toMatch(/Fix off-by-one/);
  });

  it("the prompt section labels each diff and tells the judge not to read git history", async () => {
    const { dir } = repo();
    const s = await blindDiffSection(dir, [{ label: "A", branch: "flows/f1/A-1" }, { label: "B", branch: "flows/f1/B-1" }]);
    expect(s).toMatch(/Candidate A diff:\n```diff/);
    expect(s).toContain("Candidate B diff:\n(not available)");
    expect(s).toContain("Do not read the candidates' branches, commits or logs with git.");
    expect(s).not.toMatch(MODEL);
  });

  it("the judge's launch names the candidates' copies and its brief hides commits and model names", async () => {
    const w = await start(TEMPLATES["arena@v1"]({ goal: "Fix sumFirst", seed: "draft-1" }));
    for (const id of ["A", "B"]) {
      w.ev({ type: "turn.completed", key: `turn:${w.agentOf(id)}:t1`, agentId: w.agentOf(id), turnId: "t1", outcome: "completed", artifact: { uri: `flows://f1/${id}/1`, digest: `sha256:${id}`, rev: 1 }, predicateMet: true,
        summary: `Committed 4bc9e86 on my branch.\nCo-Authored-By: Claude Haiku <noreply@anthropic.com>`, findings: [{ id: `F-${id}`, claim: "Codex ran node --test", sources: [] }] });
    }
    await w.runner.drain();
    const judge = (w.remote.launched as Extract<Command, { kind: "launch" }>[]).find((c) => c.attemptId.startsWith("judge#"))!;
    expect(judge.blindDiffs).toEqual([{ label: "A", key: "f1/A#1" }, { label: "B", key: "f1/B#1" }]);
    expect(judge.blindDiffs!.map((d) => branchFor(d.key))).toEqual(["flows/f1/A-1", "flows/f1/B-1"]);
    expect(judge.brief).toContain("Candidate A r1 (sha256:A): Committed [commit] on my branch.");
    expect(judge.brief).not.toMatch(MODEL);
    expect(judge.brief).not.toContain("4bc9e86");
  });

  it("hiding model names leaves ordinary words alone", () => {
    expect(hideModel("octopus is affable; /tmp/claude-501 ran claude-haiku-5-5 and Codex\nCo-Authored-By: x")).toBe("octopus is affable; /tmp/[hidden]-501 ran [hidden]-[hidden]-5-5 and [hidden]");
  });

  it("every isolated seat is told to add no model trailer", () => {
    expect(COPY_RULES).toContain("Add no Co-Authored-By or other trailer naming a tool or model");
  });
});
