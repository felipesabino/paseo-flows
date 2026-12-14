// Script waits: what the step card and the inspector show, Check now, and the dry-run check presets.
import { useRpc } from "@getpaseo/plugin/client";
import { useState } from "react";
import type { Flow, Node } from "../shared/domain";
import { SCRIPTS_DIR } from "../shared/domain";
import { DevCheckRpc } from "../shared/rpc";
import { Btn, Card, ErrorText, Row, T, useAct, useUi } from "./ui";

export const scriptOf = (n: Node) => (typeof n.spec.adapter === "object" ? n.spec.adapter : undefined);
export const waitOf = (f: Flow, nodeId: string) => Object.values(f.waits).find((w) => w.nodeId === nodeId);
/** Engine minutes since the epoch, as a local clock time. */
export const clock = (min: number) => { const d = new Date(min * 60000); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

/** One line for the step card: last exit and the next check, or "checking". */
export function waitLine(f: Flow, n: Node) {
  const w = waitOf(f, n.spec.id);
  if (!w || !scriptOf(n)) return "";
  return `${w.lastExit != null ? `exit ${w.lastExit} · ` : ""}${w.inflight ? "checking now" : `next check ${clock(w.nextCheckAt)}`}`;
}

const PRESETS = [{ label: "not yet", result: "not_yet" }, { label: "done", result: "done" }, { label: "failed", result: "failed" }] as const;

export function WaitPanel({ f, n }: { f: Flow; n: Node }) {
  const { snap } = useUi();
  const s = scriptOf(n);
  const w = waitOf(f, n.spec.id);
  const { run, err, busy } = useAct();
  const dev = useRpc(DevCheckRpc);
  const [devErr, setDevErr] = useState<string>();
  if (!s) return null;
  return (
    <Card testID="wait-panel">
      <T bold>{`Script ${s.script}${s.args.length ? ` ${s.args.join(" ")}` : ""}`}</T>
      <T size="sm" muted mono>{`${SCRIPTS_DIR}/${s.script}${s.sha256 ? ` · sha256 ${s.sha256.slice(0, 16)}…` : ""}`}</T>
      {w ? (
        <>
          <T>{`Last output: ${w.lastOutput || (w.checks ? "none" : "not checked yet")}`}</T>
          <T size="sm" muted>{`Last exit: ${w.lastExit ?? "none"} · ${w.checks} check${w.checks === 1 ? "" : "s"} · ${w.inflight ? "checking now" : `next check at ${clock(w.nextCheckAt)}`}`}</T>
          <T size="sm" muted>Exit 0 is done, 75 is not yet, anything else fails the step. Checks use no model slot.</T>
          <Row>
            <Btn label={w.inflight ? "Checking…" : "Check now"} primary disabled={busy || !!w.inflight} onPress={() => run({ type: "wait.check_now", flowId: f.id, waitId: w.id })} testID="check-now" />
          </Row>
        </>
      ) : <T size="sm" muted>{n.status === "blocked" ? "Starts when the steps before it are done." : "This wait has ended."}</T>}
      <ErrorText text={err} />
      {snap.dry && w ? (
        <>
          <T size="sm" muted>Simulation · dry run only: the script never runs. Pick the next check's result; it runs now.</T>
          <Row>
            {PRESETS.map((p) => <Btn key={p.result} small label={`Simulate check: ${p.label}`} onPress={async () => {
              setDevErr(undefined);
              try { const r = await dev({ flowId: f.id, waitId: w.id, result: p.result }); setDevErr(r.rejected); } catch (e) { setDevErr(String(e)); }
            }} />)}
          </Row>
          <ErrorText text={devErr} />
        </>
      ) : null}
    </Card>
  );
}
