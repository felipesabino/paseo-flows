// What a judge sees of a blind candidate's work: the squashed diff of its branch, built by Flows (issue 30).
import { execCommand } from "@getpaseo/plugin/server";

const MAX_CHARS = 20_000;
const MAX_BUFFER = 16 * 1024 * 1024; // read the whole diff, then cut it: a too-small buffer would drop the candidate

/** `HEAD...branch` in the origin checkout: one diff from the merge base. A diff carries no commit message, author or trailer. */
export async function blindDiff(cwd: string, branch: string): Promise<string> {
  const { stdout } = await execCommand("git", ["diff", "--no-color", "--no-ext-diff", `HEAD...refs/heads/${branch}`], { cwd, timeout: 20_000, maxBuffer: MAX_BUFFER });
  const d = stdout; // a diff has no message, author or trailer; its code stays as written
  return d.length > MAX_CHARS ? `${d.slice(0, MAX_CHARS)}\n… diff cut at ${MAX_CHARS} characters` : d;
}

/** The section appended to a judge's prompt. A candidate whose diff cannot be read says so; it never blocks the launch. */
export async function blindDiffSection(cwd: string, items: { label: string; branch: string }[]): Promise<string> {
  const parts = await Promise.all(items.map(async ({ label, branch }) => {
    const d = await blindDiff(cwd, branch).catch(() => undefined);
    return `Candidate ${label} diff:\n${d === undefined ? "(not available)" : d.trim() ? `\`\`\`diff\n${d.trimEnd()}\n\`\`\`` : "(no changes)"}`;
  }));
  return ["Flows built these diffs from each candidate's copy: squashed, with no commit messages, authors or trailers. Judge from them and the reports above. Do not read the candidates' branches, commits or logs with git.", ...parts].join("\n\n");
}
