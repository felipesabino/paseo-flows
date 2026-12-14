// Script waits: what the step card and the inspector show (script, telemetry, lease, submission, blockers), Check now,
// and the dry-run presets (plain results, or changes to the simulated Tesselo side).
import { useRpc } from "@getpaseo/plugin/client";
import { useState } from "react";
import type { Flow, Node, Wait } from "../shared/domain";
import { openBlockers, SCRIPTS_DIR } from "../shared/domain";
import { DevCheckRpc, DRY_CHECKS, DRY_OPS } from "../shared/rpc";
import { BlockerCard } from "./inbox";
import { Btn, Card, ErrorText, Row, T, useAct, useUi } from "./ui";

export const scriptOf = (n: Node) => (typeof n.spec.adapter === "object" ? n.spec.adapter : undefined);
export const waitOf = (f: Flow, nodeId: string) => Object.values(f.waits).find((w) => w.nodeId === nodeId);
/** Engine minutes since the epoch, as a local clock time. */
export const clock = (min: number) => { const d = new Date(min * 60000); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

export const duration = (min: number) => { const m = Math.max(0, Math.round(min)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
const leaseText = (w: Wait) => !w.lease ? "" : w.lease.mine ? `ours (${w.lease.holder})` : w.lease.holder ? `held by ${w.lease.holder}` : "free";
const submissionText = (w: Wait) => !w.submission ? "" : w.submission.state === "found" ? `${w.submission.key} → ${w.submission.jobId}` : w.submission.state === "missing" ? `${w.submission.key} not submitted yet` : `${w.submission.key} unknown: cannot be matched to one job`;
/** A wait whose script reports a lease or a submission (a Tesselo-style status line). */
const structured = (w: Wait) => !!(w.lease || w.submission);

/** One line for the step card: last exit and the next check, or "checking"; lease, submission and elapsed time for status waits. */
export function waitLine(f: Flow, n: Node, now: number) {
  const w = waitOf(f, n.spec.id);
  if (!w || !scriptOf(n)) return "";
  const next = w.inflight ? "checking now" : `next check ${clock(w.nextCheckAt)}`;
  if (!structured(w)) return `${w.lastExit != null ? `exit ${w.lastExit} · ` : ""}${next}`;
  const lease = w.lease ? `lease ${w.lease.mine ? "ours" : w.lease.holder ? "taken" : "free"}` : "";
  const sub = w.submission ? (w.submission.state === "found" ? w.submission.jobId! : `submission ${w.submission.state}`) : "";
  return [lease, sub, next, w.since != null ? duration(now - w.since) : ""].filter(Boolean).join(" · ");
}

const PRESET_LABEL: Record<(typeof DRY_CHECKS)[number] | (typeof DRY_OPS)[number], string> = {
  not_yet: "Simulate check: not yet", done: "Simulate check: done", failed: "Simulate check: failed",
  free_lease: "Simulate: free the lease", lose_lease: "Simulate: lose the lease", forget_submission: "Simulate: unknown submission",
  finish_run: "Simulate: finish the run", finish_run_bad_data: "Simulate: finish, data check fails", restore: "Simulate: restore",
};

export function WaitPanel({ f, n }: { f: Flow; n: Node }) {
  const { snap } = useUi();
  const s = scriptOf(n);
  const w = waitOf(f, n.spec.id);
  const { run, err, busy } = useAct();
  const dev = useRpc(DevCheckRpc);
  const [devErr, setDevErr] = useState<string>();
  if (!s) return null;
  const blockers = openBlockers(f).filter((b) => b.nodeId === n.spec.id);
  const ops = s.script === "tesselo-status";
  return (
    <Card testID="wait-panel">
      <T bold>{`Script ${s.script}${s.args.length ? ` ${s.args.join(" ")}` : ""}`}</T>
      <T size="sm" muted mono>{`${SCRIPTS_DIR}/${s.script}${s.sha256 ? ` · sha256 ${s.sha256.slice(0, 16)}…` : ""}`}</T>
      {w ? (
        <>
          <T>{`Last output: ${w.lastOutput || (w.checks ? "none" : "not checked yet")}`}</T>
          <T size="sm" muted>{`Last exit: ${w.lastExit ?? "none"} · ${w.checks} check${w.checks === 1 ? "" : "s"} · ${w.inflight ? "checking now" : `next check at ${clock(w.nextCheckAt)}`}`}</T>
          <T size="sm">{`Last check ${w.lastCheckAt != null ? clock(w.lastCheckAt) : "none yet"}${w.lastOkAt != null && w.lastOkAt !== w.lastCheckAt ? ` (last good ${clock(w.lastOkAt)})` : ""} · next check ${w.inflight ? "running now" : clock(w.nextCheckAt)}${w.since != null ? ` · elapsed ${duration(snap.now - w.since)}` : ""} · no model slot`}</T>
          {w.lease ? <T size="sm">{`Lease: ${leaseText(w)}${w.lease.expiresAt != null ? ` · expires ${clock(w.lease.expiresAt)}` : ""}`}</T> : null}
          {w.submission ? <T size="sm">{`Submission: ${submissionText(w)}`}</T> : null}
          {w.revision ? <T size="sm" mono>{`Deployed revision: ${w.revision}`}</T> : null}
          {w.dataCheck ? <T size="sm">{`Data check: ${w.dataCheck.ok ? "passed" : "failed"} · ${w.dataCheck.detail}`}</T> : null}
          <T size="sm" muted>Exit 0 is done, 75 is not yet, anything else fails the step. Checks use no model slot.</T>
          <Row>
            <Btn label={w.inflight ? "Checking…" : "Check now"} primary disabled={busy || !!w.inflight} onPress={() => run({ type: "wait.check_now", flowId: f.id, waitId: w.id })} testID="check-now" />
          </Row>
        </>
      ) : <T size="sm" muted>{n.status === "blocked" ? "Starts when the steps before it are done." : "This wait has ended."}</T>}
      <ErrorText text={err} />
      {blockers.map((b) => f.actions[b.id]?.status === "open" ? <BlockerCard key={b.id} f={f} a={f.actions[b.id]} /> : null)}
      {snap.dry && (w || blockers.length) ? (
        <>
          <T size="sm" muted>{ops ? "Simulation · dry run only: changes the simulated Tesselo side, then checks now." : "Simulation · dry run only: the script never runs. Pick the next check's result; it runs now."}</T>
          <Row>
            {(ops ? DRY_OPS : DRY_CHECKS).map((p) => <Btn key={p} small label={PRESET_LABEL[p]} onPress={async () => {
              setDevErr(undefined);
              try { const r = await dev({ flowId: f.id, waitId: w?.id ?? `${n.spec.id}-wait`, result: p }); setDevErr(r.rejected); } catch (e) { setDevErr(String(e)); }
            }} />)}
          </Row>
          <ErrorText text={devErr} />
        </>
      ) : null}
    </Card>
  );
}
