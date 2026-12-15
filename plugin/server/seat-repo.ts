// Check a seat's isolated copy for committed work and a clean tree.
import { execCommand } from "@getpaseo/plugin/server";

export type RepoState = { committed: boolean; clean: boolean; detail?: string };

/** Check that `deliverable` is committed and the tree is clean, from the seat's own worktree. */
export async function seatRepoState(seatCwd: string, deliverable: string): Promise<RepoState> {
  const git = async (...args: string[]) => (await execCommand("git", args, { cwd: seatCwd, timeout: 10_000 })).stdout;
  const porcelain = (await git("status", "--porcelain")).trim();
  const clean = !porcelain;
  const committed = await execCommand("git", ["cat-file", "-e", `HEAD:${deliverable}`], { cwd: seatCwd, timeout: 10_000 }).then(() => true, () => false);
  if (!committed) return { committed: false, clean, detail: `${deliverable} is not committed on the seat branch.` };
  if (!clean) return { committed: true, clean: false, detail: `Uncommitted changes: ${porcelain.split("\n").slice(0, 5).join(", ")}` };
  return { committed: true, clean: true };
}

/** Find the worktree path for a branch, from the origin checkout. Returns undefined when no worktree has that branch checked out. */
export async function findWorktree(originCwd: string, branch: string): Promise<string | undefined> {
  const out = (await execCommand("git", ["worktree", "list", "--porcelain"], { cwd: originCwd, timeout: 10_000 })).stdout;
  let currentPath: string | undefined;
  for (const line of out.split("\n")) {
    if (line.startsWith("worktree ")) currentPath = line.slice("worktree ".length);
    if (line === `branch refs/heads/${branch}` && currentPath) return currentPath;
  }
  return undefined;
}
