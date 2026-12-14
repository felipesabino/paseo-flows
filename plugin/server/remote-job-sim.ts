// remote job simulator: the remote side Flows watches, on any clock. Flows only reads it, through `run`, which prints what a
// read-only status script would print. The write methods play the remote service, its scheduler or an operator in tests and dry run.
// Every method maps to a contract in docs/remote-job-contract.md; none of them is known for the real system.
import type { DataCheck } from "../shared/domain";
import { NOT_YET, type StatusLine } from "./scripts";

export const STATUS_SCRIPT = "job-status";
export type JobState = "queued" | "running" | "succeeded" | "failed" | "cancelled";
export type Job = { id: string; key: string; revision: string; env: string; resource?: string; state: JobState; startedAt?: number; minutes: number; retake?: boolean };
type LeaseRec = { holder: string; expiresAt: number; renew: boolean };

/** What Flows needs from the remote service (T1–T6). Flows calls only the read methods, and only through a status script. */
export interface RemoteJobOps {
  status(jobId: string): { state: JobState; pct: number } | "unknown"; // T1 status reporting
  lease(resource: string): { holder: string; expiresAt: number } | null; // T2 lock (read)
  findSubmission(key: string): Job | null | "unknown"; // T3 submission correlation
  deployedRevision(env: string): string | null; // T4 deployed revision
  cancel(jobId: string): "confirmed" | "unknown"; // T5 cancellation (write; never called by Flows)
  validate(jobId: string): DataCheck | "pending"; // T6 output validation
}

/** Wait arguments: `submission=<key>`, `lease=<resource>`, `env=<env>`, `validate`. */
export function target(args: string[]) {
  const kv = Object.fromEntries(args.map((a) => [a.split("=")[0], a.includes("=") ? a.slice(a.indexOf("=") + 1) : "yes"]));
  return { submission: kv.submission as string | undefined, lease: kv.lease as string | undefined, env: kv.env as string | undefined, validate: kv.validate === "yes" };
}

const TTL = 10; // minutes a lease lives without renewal
const iso = (min: number) => new Date(min * 60000).toISOString();

export class RemoteJobSim implements RemoteJobOps {
  jobs: Job[] = [];
  leases = new Map<string, LeaseRec>();
  revisions = new Map<string, string>(); // env -> deployed revision
  forgotten = new Set<string>(); // submission keys the scheduler cannot match any more
  badData = new Map<string, string>(); // jobId -> why its outputs fail validation
  /** Telemetry outage: every read throws. */
  down = false;
  /** Write calls, to prove Flows never makes one. */
  writes: string[] = [];

  constructor(private now: () => number) {}

  // ---------- read side (T1–T4, T6) ----------
  status(jobId: string) {
    this.advance();
    const j = this.jobs.find((x) => x.id === jobId);
    if (!j) return "unknown" as const;
    const pct = j.state === "succeeded" ? 100 : j.startedAt == null ? 0 : Math.min(99, Math.floor(((this.now() - j.startedAt) / j.minutes) * 100));
    return { state: j.state, pct };
  }
  lease(resource: string) {
    this.advance();
    const l = this.leases.get(resource);
    return l ? { holder: l.holder, expiresAt: l.expiresAt } : null;
  }
  findSubmission(key: string) {
    const hits = this.jobs.filter((j) => j.key === key);
    if (this.forgotten.has(key) || hits.length > 1) return "unknown" as const;
    return hits[0] ?? null;
  }
  deployedRevision(env: string) { return this.revisions.get(env) ?? null; }
  validate(jobId: string): DataCheck | "pending" {
    const j = this.jobs.find((x) => x.id === jobId);
    if (j?.state !== "succeeded") return "pending";
    const bad = this.badData.get(jobId);
    return bad ? { ok: false, detail: bad } : { ok: true, detail: "Schema OK · keys unique · fresh · rows within ±5%" };
  }

  /** The read-only status script: exit code and one JSON status line, exactly what a real `job-status` would print. */
  run(args: string[]): { code: number; line: string } {
    if (this.down) throw new Error("the remote service status unreachable");
    const t = target(args);
    const s: StatusLine = {};
    let code = NOT_YET;
    let jobId: string | undefined;
    if (t.submission) {
      const sub = this.findSubmission(t.submission);
      if (sub === "unknown") { s.submission = { key: t.submission, state: "unknown" }; s.message = `Submission ${t.submission} cannot be matched to one job`; }
      else if (!sub) { s.submission = { key: t.submission, state: "missing" }; s.message = `${t.submission} is not submitted yet`; }
      else {
        jobId = sub.id;
        const st = this.status(sub.id);
        s.submission = { key: t.submission, state: "found", jobId };
        if (st !== "unknown") {
          s.progress = st.pct;
          s.message = `${sub.id} ${st.state} · ${st.pct}%`;
          code = st.state === "succeeded" ? 0 : st.state === "failed" || st.state === "cancelled" ? 1 : NOT_YET;
          if (t.validate && st.state === "succeeded") {
            const v = this.validate(sub.id);
            if (v !== "pending") { s.dataCheck = v; s.message = v.detail; code = v.ok ? 0 : 1; }
          } else if (t.validate && code === 0) code = NOT_YET;
        }
      }
      if (t.env) { const r = this.deployedRevision(t.env); if (r) s.revision = r; }
    }
    if (t.lease) {
      const l = this.lease(t.lease);
      s.lease = { holder: l?.holder ?? null, mine: !!l && l.holder === jobId, ...(l ? { expires: iso(l.expiresAt) } : {}) };
      if (!t.submission) { code = l ? NOT_YET : 0; s.message = l ? `Lock held by ${l.holder}` : `${t.lease} lease is free`; }
    }
    return { code, line: JSON.stringify(s) };
  }

  // ---------- write side: the remote service, its scheduler or an operator; never Flows ----------
  /** Submits a run: it takes the lease when free, deploys `revision` to `env`, runs `minutes`, and renews its lease. */
  submit(key: string, revision: string, env: string, opts: { resource?: string; minutes?: number } = {}) {
    this.writes.push(`submit ${key}`);
    const j: Job = { id: `run-${this.jobs.length + 1}`, key, revision, env, resource: opts.resource, state: "queued", minutes: opts.minutes ?? 240 };
    this.jobs.push(j);
    this.advance();
    return j;
  }
  /** Another holder keeps the lease for `minutes` (no renewal). */
  hold(resource: string, holder: string, minutes: number) { this.writes.push(`hold ${resource}`); this.leases.set(resource, { holder, expiresAt: this.now() + minutes, renew: false }); }
  release(resource: string) { this.writes.push(`release ${resource}`); this.leases.delete(resource); this.advance(); }
  /** Fault: someone else takes the lease while a run holds it. The run takes it back once it is free again. */
  steal(resource: string, holder: string, minutes = 60) {
    this.writes.push(`steal ${resource}`);
    const victim = this.jobs.find((j) => j.id === this.leases.get(resource)?.holder);
    if (victim) victim.retake = true;
    this.leases.set(resource, { holder, expiresAt: this.now() + minutes, renew: false });
  }
  /** Fault: the holder stops renewing; the lease expires after its TTL. */
  stopRenewing(resource: string) { const l = this.leases.get(resource); if (l) { l.renew = false; l.expiresAt = this.now() + TTL; } }
  forget(key: string) { this.forgotten.add(key); }
  failData(jobId: string, detail: string) { this.badData.set(jobId, detail); }
  /** Fault: the run itself fails; it releases its lease. */
  failRun(jobId: string) { const j = this.jobs.find((x) => x.id === jobId); if (j?.state === "running") { j.state = "failed"; this.dropLeaseOf(j); } }
  finish(jobId: string) { const j = this.jobs.find((x) => x.id === jobId); if (j?.state === "running") j.startedAt = this.now() - j.minutes; this.advance(); }
  cancel(jobId: string) {
    this.writes.push(`cancel ${jobId}`);
    const j = this.jobs.find((x) => x.id === jobId);
    if (!j) return "unknown" as const;
    if (j.state === "queued" || j.state === "running") { j.state = "cancelled"; this.dropLeaseOf(j); }
    return "confirmed" as const;
  }

  /** Time passes: finished runs release their lease, running ones renew it, expired leases go, queued runs take a free one. */
  private advance() {
    const now = this.now();
    for (const j of this.jobs) {
      if (j.state === "running" && now >= j.startedAt! + j.minutes) { j.state = "succeeded"; this.dropLeaseOf(j); }
      const l = j.resource ? this.leases.get(j.resource) : undefined;
      if (j.state === "running" && l?.holder === j.id && l.renew) l.expiresAt = now + TTL; // the run renews on its own
    }
    for (const [r, l] of this.leases) if (l.expiresAt <= now) this.leases.delete(r);
    for (const j of this.jobs) {
      if (j.state === "running" && j.retake && j.resource && !this.leases.has(j.resource)) { j.retake = false; this.leases.set(j.resource, { holder: j.id, expiresAt: now + TTL, renew: true }); }
      if (j.state !== "queued" || (j.resource && this.leases.has(j.resource))) continue;
      if (j.resource) this.leases.set(j.resource, { holder: j.id, expiresAt: now + TTL, renew: true });
      j.state = "running"; j.startedAt = now; this.revisions.set(j.env, j.revision);
    }
  }
  private dropLeaseOf(j: Job) { if (j.resource && this.leases.get(j.resource)?.holder === j.id) this.leases.delete(j.resource); }
}
