// Script steps: a wait runs a script committed in the origin workspace's `.paseo/flows/scripts/` folder.
// Exit 0 = done, 75 = not yet, anything else (or a timeout) = failed. Scripts must be read-only checks: a crash mid-check runs them again.
import type { ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { execCommand, spawnProcess, terminateProcess } from "@getpaseo/plugin/server";
import { z } from "zod";
import type { ScriptRef } from "../shared/domain";
import { SCRIPT_NAME, SCRIPTS_DIR } from "../shared/domain";
import type { CheckResult } from "./engine/runner";
import type { ScriptView } from "../shared/rpc";

export type ScriptInfo = ScriptView;

export const NOT_YET = 75;
const TIMEOUT_MS = 5 * 60_000;
const MAX_BYTES = 64 * 1024;

/** Checks that `name` is a regular, executable, git-tracked file inside the folder (no symlink, no escape) and reads it. */
export async function inspectScript(root: string, name: string): Promise<ScriptInfo> {
  const fail = (error: string): ScriptInfo => ({ ok: false, name, error: `Script "${name}" ${error}` });
  if (!SCRIPT_NAME.test(name)) return fail(`is not a plain file name in ${SCRIPTS_DIR} (no "/", no "..", no leading dot).`);
  const rel = `${SCRIPTS_DIR}/${name}`;
  try {
    const realRoot = await realpath(root);
    if ((await realpath(join(root, SCRIPTS_DIR)).catch(() => "")) !== join(realRoot, SCRIPTS_DIR)) return fail(`cannot be used: ${SCRIPTS_DIR} is missing or is a symlink.`);
    const st = await lstat(join(realRoot, rel)).catch(() => null);
    if (!st) return fail(`does not exist in ${SCRIPTS_DIR}.`);
    if (st.isSymbolicLink()) return fail("is a symlink. Commit the script itself.");
    if (!st.isFile()) return fail("is not a regular file.");
    if (!(st.mode & 0o111)) return fail("is not executable (chmod +x, then commit).");
    if (st.size > MAX_BYTES) return fail(`is larger than ${MAX_BYTES / 1024} KB.`);
    const tracked = await execCommand("git", ["ls-files", "--error-unmatch", "--", rel], { cwd: realRoot, timeout: 10_000 }).then(() => true, () => false);
    if (!tracked) return fail("is not tracked by git. Commit it first.");
    const bytes = await readFile(join(realRoot, rel));
    return { ok: true, name, path: rel, content: bytes.toString("utf8"), sha256: createHash("sha256").update(bytes).digest("hex") };
  } catch (e) {
    return fail(`cannot be read: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Every tracked file directly in the folder, inspected. */
export async function listScripts(root: string): Promise<ScriptInfo[]> {
  const out = await execCommand("git", ["ls-files", "--", SCRIPTS_DIR], { cwd: root, timeout: 10_000 }).catch(() => ({ stdout: "" }));
  const names = out.stdout.split("\n").map((l) => l.slice(SCRIPTS_DIR.length + 1)).filter((n) => n && !n.includes("/"));
  return Promise.all(names.map((n) => inspectScript(root, n)));
}

const lastLine = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean).pop() ?? "";
const short = (l: string) => (l.length > 200 ? `${l.slice(0, 199)}…` : l);

/** Script runs in flight. `stopScripts` kills them when the plugin stops; the check stays "dispatching" and re-runs at next start. */
const live = new Set<ChildProcess>();
const killGroup = (child: ChildProcess) => { try { process.kill(-child.pid!, "SIGKILL"); } catch { void terminateProcess(child); } };
export const stopScripts = () => { for (const c of live) killGroup(c); live.clear(); };
export const liveScripts = () => live.size;

/** One check: re-inspect, compare with the sha256 pinned at launch, run with argv (no shell), no stdin and a minimal env. */
export async function runScript(root: string, ref: ScriptRef, timeoutMs = TIMEOUT_MS, extraEnv?: Record<string, string>): Promise<CheckResult> {
  const failed = (reason: string, exit?: number, output?: string): CheckResult => ({ ok: true, remote: "failed", reason, exit, output });
  const info = await inspectScript(root, ref.script);
  if (!info.ok) return failed(`${info.error} The step cannot continue.`);
  if (ref.sha256 && info.sha256 !== ref.sha256) return failed(`Script "${ref.script}" changed since launch (pinned sha256 ${ref.sha256.slice(0, 12)}…, now ${info.sha256.slice(0, 12)}…). Launch a new flow to use the new version.`);
  return new Promise((resolve) => {
    const child = spawnProcess(join(root, info.path), ref.args, { cwd: root, env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin:/usr/local/bin:/opt/homebrew/bin", HOME: homedir(), ...extraEnv }, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" });
    live.add(child);
    let out = "";
    let timedOut = false;
    child.stdout?.on("data", (d: Buffer) => { if (out.length < MAX_BYTES) out += d.toString("utf8"); });
    // Kill the whole process group: a child of the script (sleep, curl) would otherwise keep the pipes open.
    const timer = setTimeout(() => { timedOut = true; killGroup(child); }, timeoutMs);
    child.on("error", (e) => { clearTimeout(timer); live.delete(child); resolve(failed(`Script "${ref.script}" could not start: ${e.message}`)); });
    child.on("close", (code) => {
      clearTimeout(timer);
      live.delete(child);
      if (timedOut) return resolve(failed(`Script "${ref.script}" timed out after ${Math.round(timeoutMs / 1000)} s.`, undefined, short(lastLine(out))));
      resolve(scriptResult(ref.script, code, lastLine(out)));
    });
  });
}

/** Optional structured last line: a read-only status script (for example a remote service's) prints one JSON object. */
export const StatusLineSchema = z.object({
  message: z.string().max(200).optional(),
  progress: z.number().min(0).max(100).optional(),
  lease: z.object({ holder: z.string().nullable(), mine: z.boolean(), expires: z.iso.datetime().optional() }).optional(),
  submission: z.object({ key: z.string().max(200), state: z.enum(["missing", "found", "unknown"]), jobId: z.string().max(200).optional() }).optional(),
  revision: z.string().max(200).optional(),
  dataCheck: z.object({ ok: z.boolean(), detail: z.string().max(200) }).optional(),
}).strict();
export type StatusLine = z.input<typeof StatusLineSchema>;

/** Exit code and last stdout line to a check result. A line starting with "{" must be a valid status line, or the result is unknown. */
export function scriptResult(name: string, code: number | null, line: string): CheckResult {
  let facts: Partial<CheckResult> = {};
  let text = short(line);
  if (line.startsWith("{")) {
    let parsed: ReturnType<typeof StatusLineSchema.safeParse> | undefined;
    try { parsed = StatusLineSchema.safeParse(JSON.parse(line)); } catch { /* not JSON: handled below */ }
    if (!parsed?.success) return { ok: false, exit: code ?? undefined, output: short(line), reason: `Script "${name}" printed an invalid status line. Unknown is not success.` };
    const { message, lease, ...rest } = parsed.data;
    text = message ?? "";
    facts = { ...rest, ...(lease ? { lease: { holder: lease.holder, mine: lease.mine, ...(lease.expires ? { expiresAt: Date.parse(lease.expires) / 60000 } : {}) } } : {}) };
  }
  if (code === 0) return { ok: true, remote: "succeeded", exit: 0, output: text, ...facts };
  if (code === NOT_YET) return { ok: true, remote: "running", exit: NOT_YET, output: text, ...facts };
  return { ok: true, remote: "failed", reason: text || `Script "${name}" exited with code ${code}.`, exit: code ?? undefined, output: text, ...facts };
}
