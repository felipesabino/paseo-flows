// External waits: checked at once, then on a schedule; unknown is never success.
import type { Command, EngineEvent, Flow, Wait } from "../../shared/domain";
import { setStatus } from "./nodes";

const CHECK_EVERY = 2; // minutes
const MAX_BACKOFF = 16;
const NO_PROGRESS_WARN = 30;

export function startWait(f: Flow, nodeId: string, condition: string, now: number, jobHandle?: string, every = CHECK_EVERY) {
  const id = `${nodeId}-wait`;
  const n = f.nodes[nodeId];
  const a = n.spec.adapter;
  n.waitRounds = (n.waitRounds ?? 0) + 1; // a restarted wait needs new check opKeys: the outbox keeps the old ones
  f.waits[id] = { id, nodeId, condition, jobHandle, every, backoff: every, nextCheckAt: now, remote: "unknown", checks: 0, since: now, round: n.waitRounds, ...(typeof a === "object" ? { script: a.script } : {}) };
  setStatus(f.nodes[nodeId], "waiting", `${condition}. No model slot while waiting.`);
}

/** Deterministic jitter in [0, 0.5) minutes so retries of many waits do not align. */
export function jitter(id: string, n: number) {
  let h = 2166136261;
  for (const c of `${id}:${n}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h >>> 0) % 30) / 60;
}

export function dueChecks(f: Flow, now: number, out: Command[]) {
  // Monitoring continues while paused; cancel removed the waits.
  for (const w of Object.values(f.waits)) {
    if (w.inflight || w.nextCheckAt > now) continue;
    w.inflight = `${f.id}:${w.id}${(w.round ?? 1) > 1 ? `:r${w.round}` : ""}:check:${w.checks + 1}`;
    const a = f.nodes[w.nodeId].spec.adapter;
    out.push({ kind: "check", opKey: w.inflight, flowId: f.id, waitId: w.id, jobHandle: w.jobHandle, ...(typeof a === "object" ? { script: a, cwd: f.origin.cwd } : {}) });
  }
}

/** "Check now": the next check is due at once. While a check runs, nothing changes: no second check starts. */
export function checkNow(w: Wait, now: number) {
  if (!w.inflight) w.nextCheckAt = Math.min(w.nextCheckAt, now);
}

export function applyCheck(f: Flow, w: Wait, ev: Extract<EngineEvent, { type: "wait.checked" }>, now: number) {
  const n = f.nodes[w.nodeId];
  w.inflight = undefined;
  w.checks += 1;
  w.lastCheckAt = now;
  if (!ev.ok) {
    w.backoff = Math.min(w.backoff * 2, MAX_BACKOFF);
    w.nextCheckAt = now + w.backoff + jitter(w.id, w.checks);
    setStatus(n, "unknown", `Status unknown: the last check failed${w.lastOkAt != null ? `; last good check at minute ${w.lastOkAt}` : ""}. Unknown is not success. Next check in ${w.backoff} min.`);
    return;
  }
  w.remote = ev.remote ?? "running";
  // A plain script that is not ready yet is asked again after 4, 8, then every 16 min; other waits keep their interval.
  // A structured status line (progress, lease or submission) keeps the regular interval: lease loss must show within minutes.
  const structured = ev.progress != null || ev.lease != null || ev.submission != null;
  w.backoff = w.script && w.remote === "running" && !structured ? Math.min(w.backoff * 2, MAX_BACKOFF) : w.every;
  w.lastOkAt = now;
  w.nextCheckAt = now + w.backoff;
  if (ev.exit != null) w.lastExit = ev.exit;
  if (ev.output != null) w.lastOutput = ev.output;
  if (ev.lease) w.lease = ev.lease;
  if (ev.submission) w.submission = ev.submission;
  if (ev.revision) w.revision = ev.revision;
  if (ev.dataCheck) w.dataCheck = ev.dataCheck;
  const progress = ev.progress ?? ev.output;
  if (progress != null && progress !== w.lastProgress?.value) w.lastProgress = { value: progress, at: now };
  // The wait record goes away when it ends, so the step's reason keeps the script's exit code and last line.
  const exit = ev.exit != null ? `Exit ${ev.exit} · ` : "";
  if (w.remote === "succeeded") { delete f.waits[w.id]; setStatus(n, "done", w.script ? `${exit}${ev.output || "no output"}` : undefined); return; }
  if (w.remote === "failed") { delete f.waits[w.id]; setStatus(n, "failed", `${exit}${ev.reason ?? "The remote job reported failure."}`); return; }
  const stalled = w.lastProgress && now - w.lastProgress.at >= NO_PROGRESS_WARN;
  const held = w.lease?.holder && !w.lease.mine && !w.lastOutput?.includes(w.lease.holder) ? ` Lock held by ${w.lease.holder}.` : "";
  const notYet = w.script ? `Not yet: ${w.lastOutput || "no output"}. Next check in ${w.backoff} min.` : `${w.condition}.`;
  setStatus(n, "waiting", stalled ? `No progress for ${Math.round(now - w.lastProgress!.at)} min while checks succeed: the job may be stalled.${held}` : `${notYet}${held}`);
}
