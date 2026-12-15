// "Delete seat branches" in the origin repo (issue 31). Only flows/<flowId>/* names, only branches no worktree has checked out.
import { execCommand } from "@getpaseo/plugin/server";
import { branchFor } from "../shared/templates";
import { DefiniteFailure } from "./engine/runner";

/** Deletes the listed branches that still exist. Idempotent: a second run deletes nothing. Refuses, deleting nothing, while
 *  any listed branch is checked out in a live worktree (a seat copy not archived yet). Runs `git worktree prune` first. */
export async function deleteSeatBranches(cwd: string, flowId: string, names: string[]): Promise<{ deleted: string[] }> {
  const prefix = `${branchFor(flowId)}/`;
  const git = async (...args: string[]) => (await execCommand("git", args, { cwd, timeout: 20_000 })).stdout;
  const mine = new Set(names.filter((n) => n.startsWith(prefix)));
  const existing = (await git("for-each-ref", "--format=%(refname:short)", `refs/heads/${prefix}`)).split("\n").filter((b) => mine.has(b));
  // Forget worktrees whose folder is gone (an archived copy): they hold no work, but git would still refuse the delete.
  await git("worktree", "prune");
  const open = [...(await git("worktree", "list", "--porcelain")).matchAll(/^branch refs\/heads\/(.+)$/gm)].map((m) => m[1]);
  const busy = existing.filter((b) => open.includes(b));
  if (busy.length) throw new DefiniteFailure(`Seat copies are still open on ${busy.join(", ")}. Archive those seat workspaces (paseo workspace archive <id>), then try again.`);
  if (existing.length) await git("branch", "-D", ...existing);
  return { deleted: existing };
}
