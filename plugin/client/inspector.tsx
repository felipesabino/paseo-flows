// Step inspector: status, attempts, findings, artifact; follow up, fork, conversation, and the dry-run turn simulator.
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { AgentChat } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { View } from "react-native";
import type { Flow } from "../shared/domain";
import { openPermissions } from "../shared/domain";
import { usageLong, usageShort } from "../shared/usage";
import { Permission } from "./inbox";
import { WaitPanel } from "./wait";
import { Reconcile } from "./reconcile";
import { nextPlanFromNode, stripPlanBlocks, type Report } from "../shared/report";
import { hasRejectFinding, MAX_REWORK_ROUNDS, reworkStatus } from "../shared/rework";
import { DevPermissionRpc, DevTurnRpc } from "../shared/rpc";
import { blinded, isCandidateGate, roleOf, VALIDATION_WALKTHROUGH } from "../shared/templates";
import { NextFlowCard } from "./next-flow";
import { ExecutionTree } from "./execution";
import { Btn, Card, ErrorText, Field, Option, Outgoing, pinnedProfile, Row, Section, StatusLabel, T, useAct, useUi } from "./ui";

const FOLLOW_UPS = ["Summarize what changed since your last report.", "Show the primary source for each claim.", "Stop and report what you have now."];

export function Inspector({ f, id, navigation, onGoInbox, onStartedFlow }: { f: Flow; id: string; navigation: PluginScreenProps["navigation"]; onGoInbox: () => void; onStartedFlow: (flowId: string) => void }) {
  const { snap, theme } = useUi();
  const n = f.nodes[id];
  const [mode, setMode] = useState<"none" | "follow" | "fork" | "chat">("none");
  if (!n) return null;
  const p = pinnedProfile(f, n.spec.profile);
  const attempts = n.attempts.map((a) => f.attempts[a]);
  const agentId = [...attempts].reverse().map((a) => a.agentId).find(Boolean);
  const seat = n.spec.kind === "seat";
  const decisionGate = n.spec.kind === "gate" && !!n.spec.select?.length && !isCandidateGate(f.nodes, n.spec);
  const open = Object.values(f.actions).find((a) => a.nodeId === id && a.status === "open");
  const perms = openPermissions(f, id);
  const closedPerms = Object.values(f.actions).filter((a) => a.nodeId === id && a.permission && a.status !== "open");
  const blind = blinded(f, id);
  const nextPlan = seat ? nextPlanFromNode(n) : { status: "none" as const };
  const summaryText = n.summary ? (nextPlan.status === "valid" ? stripPlanBlocks(n.summary) : n.summary) : "";
  return (
    <View style={{ gap: 12 }} testID="inspector">
      <View style={{ gap: 4 }}>
        <T size="sm" muted>{`${n.spec.kind === "seat" ? "Seat" : n.spec.kind === "gate" ? "Human gate" : n.spec.kind === "join" ? "Join point" : "Adapter step"} · ${f.id}`}</T>
        <T size="lg" bold>{`${id} · ${n.spec.task}`}</T>
        {n.spec.done ? <T size="sm" muted>{`Step done when: ${n.spec.done}`}</T> : null}
        {n.spec.check ? <T size="sm" muted mono>{`Check: ${n.spec.check.deliverable} · ${n.spec.check.verify}`}</T> : null}
        <Row>
          <StatusLabel status={n.status} />
          {hasRejectFinding(n) ? <T size="sm" bold tone={theme.colors.statusDanger}>Verifier rejected</T> : null}
          {n.spec.rework ? <T size="sm" bold tone={theme.colors.accent}>{`Rework ${n.spec.rework.role} · round ${n.spec.rework.round}/${MAX_REWORK_ROUNDS}`}</T> : null}
        </Row>
        {n.reason ? <T muted>{n.reason}</T> : null}
        {n.spec.forkOf ? <T size="sm" muted>{`Forked from ${n.spec.forkOf}. The fork edge is history: it never blocks scheduling.`}</T> : null}
        {n.spec.needs.length ? <T size="sm" muted>{`Waits on ${n.spec.needs.map((d) => `${d} (${f.nodes[d]?.status})`).join(", ")}`}</T> : null}
        {seat ? <T size="sm" muted>{`Usage: ${blind ? (usageShort(n.usage) ? `${usageShort(n.usage)} tokens` : "none yet") : usageLong(n.usage)}`}</T> : null}
        {seat && n.spec.role ? <T size="sm" muted>{`Role ${n.spec.role} · ${f.plan.template ?? "hand-made plan"}`}</T> : null}
        {blind ? <T size="sm" muted>Candidate: profile, provider and model stay hidden, and follow-up and fork are off, until you pick a winner.</T>
          : seat ? <T size="sm" muted>{p ? `Profile ${p.id} v${p.v} · ${p.provider}${p.model ? ` ${p.model}` : ""} · ${p.role} · ${p.access}` : `Profile ${n.spec.profile}`}</T> : null}
      </View>
      {n.spec.kind === "adapter" ? <WaitPanel f={f} n={n} /> : null}
      {seat && n.status === "unknown" && attempts.at(-1) ? <Reconcile f={f} opKey={attempts.at(-1)!.opKey} what={attempts.at(-1)!.via === "send" ? "message" : "launch"} needsAgent={attempts.at(-1)!.via === "launch"} /> : null}
      {perms.map((a) => <Permission key={a.id} f={f} a={a} />)}
      {decisionGate ? (
        <Card testID="inspector-decision-gate" style={n.status === "needs_input" ? { borderColor: theme.colors.statusWarning } : undefined}>
          <T bold>End-of-flow decision &amp; validation gate</T>
          {n.spec.task.includes(VALIDATION_WALKTHROUGH) ? <T size="sm">{`Human validation walkthrough: ${VALIDATION_WALKTHROUGH}`}</T> : null}
          <T size="sm" muted>{`Options: ${n.spec.select!.join(" · ")} · Reject`}</T>
          {n.selected ? <T size="sm" bold tone={theme.colors.statusSuccess}>{`Recorded decision: ${n.selected}`}</T> : null}
          {open && !open.permission ? <Row><Btn label="Answer in Inbox" primary onPress={onGoInbox} /></Row> : null}
        </Card>
      ) : open && !open.permission ? <Card><T>{`${id} asked: ${open.question}`}</T><Btn label="Answer in Inbox" primary onPress={onGoInbox} /></Card> : null}
      <ReworkPanel f={f} id={id} />
      {seat ? (
        <Row>
          <Btn label="Follow up" selected={mode === "follow"} onPress={() => setMode(mode === "follow" ? "none" : "follow")} disabled={!agentId || blind} />
          <Btn label="Fork" selected={mode === "fork"} onPress={() => setMode(mode === "fork" ? "none" : "fork")} disabled={blind} />
          {!snap.dry && agentId && (typeof AgentChat === "function" || typeof AgentChat === "object") ? <Btn label={mode === "chat" ? "Hide conversation" : "Show conversation"} onPress={() => setMode(mode === "chat" ? "none" : "chat")} /> : null}
          {!snap.dry && agentId && navigation ? <Btn label="Open in Paseo" onPress={() => navigation.openAgent({ agentId })} /> : null}
        </Row>
      ) : null}
      {seat && snap.dry ? <T size="sm" muted>Dry run: agents are not real, so there is no conversation to show.</T> : null}
      {mode === "follow" && agentId ? <FollowUp f={f} id={id} onDone={() => setMode("none")} /> : null}
      {mode === "fork" ? <Fork f={f} id={id} onDone={() => setMode("none")} /> : null}
      {mode === "chat" && agentId ? <View style={{ height: 360, borderRadius: 8, overflow: "hidden" }}><AgentChat agentId={agentId} composer={{ controls: "none" }} /></View> : null}
      {snap.dry && seat && (n.status === "running" || perms.length > 0) ? <Simulate f={f} id={id} /> : null}
      {seat ? (
        <Section title={`Attempts (${attempts.length})`}>
          {attempts.length ? attempts.map((a) => (
            <T key={a.id} size="sm">{`#${a.n} via ${a.via} · ${blind ? "profile hidden" : a.profile} · agent ${a.agentId ?? "not started"} · ${a.result ? `${a.result.kind}${a.result.detail ? `: ${a.result.detail}` : ""}` : "no result yet"}${a.text ? ` · sent "${a.text}"` : ""}${a.usage ? ` · ${usageShort(a.usage)} tokens` : ""}${a.reportVia ? ` · reported via ${a.reportVia === "tool" ? "flow_report tool" : "flow-report block"}` : ""}${a.mode && !blind ? ` · permissions ${a.mode}` : ""}`}</T>
          )) : <T size="sm" muted>Not launched yet.</T>}
          {closedPerms.map((a) => <T key={a.id} size="sm" muted>{`${a.question.replace("Waiting for permission: ", "Permission ")} · ${a.resolution ?? a.status}`}</T>)}
        </Section>
      ) : null}
      {seat ? <ExecutionTree f={f} id={id} /> : null}
      {n.artifact ? <T size="sm" muted mono>{`Artifact r${n.artifact.rev} · ${n.artifact.digest}`}</T> : null}
      {summaryText ? <Section title="Summary"><T>{summaryText}</T></Section> : null}
      {nextPlan.status === "valid" ? <NextFlowCard f={f} nodeId={id} plan={nextPlan.plan} onStartedFlow={onStartedFlow} testID="inspector-next-flow" buttonTestID="start-next-flow" /> : null}
      {nextPlan.status === "invalid" ? (
        <Card testID="inspector-invalid-draft" style={{ borderColor: theme.colors.statusWarning }}>
          <T bold tone={theme.colors.statusWarning}>Next flow-plan draft is invalid</T>
          <T size="sm" muted>{nextPlan.error}</T>
        </Card>
      ) : null}
      {seat ? (
        <Section title={`Findings of output r${n.outputRev} (${n.findings?.length ?? 0})`}>
          {n.findings?.length ? n.findings.map((x) => (
            <Card key={x.id} style={x.verdict === "rejected" ? { borderColor: theme.colors.statusDanger } : undefined}>
              <T size="sm" mono muted>{x.id}</T>
              <T>{x.claim}</T>
              <T size="sm" muted>{`Sources: ${x.sources.join(", ") || "none"}`}</T>
              {x.limits ? <T size="sm" muted>{`Limits: ${x.limits}`}</T> : null}
              {x.repro ? <T size="sm" muted mono>{`$ ${x.repro} · expected ${x.expected ?? "?"} · actual ${x.actual ?? "?"}`}</T> : null}
              {x.verdict ? <T size="sm" bold tone={x.verdict === "rejected" ? theme.colors.statusDanger : x.verdict === "passed" ? theme.colors.statusSuccess : undefined}>{`Verdict: ${x.verdict}`}</T> : null}
            </Card>
          )) : <T size="sm" muted>No findings yet.</T>}
        </Section>
      ) : null}
    </View>
  );
}

function ReworkPanel({ f, id }: { f: Flow; id: string }) {
  const { theme } = useUi();
  const [note, setNote] = useState("");
  const { run, err, busy } = useAct();
  const n = f.nodes[id];
  const rw = reworkStatus(f, id);
  if (!n || rw.kind === "none") return null;
  const isGate = n.spec.kind === "gate";
  const reopenBtn = isGate ? (
    <Btn label="Reopen gate" disabled={busy} testID="reopen-gate-btn" onPress={() => void run({ type: "node.retry", flowId: f.id, nodeId: id })} />
  ) : null;

  if (rw.kind === "ready") {
    return (
      <Card testID="rework-panel" style={{ borderColor: theme.colors.statusWarning }}>
        <T bold>{rw.trigger === "gate" ? "Gate rejected · Rework available" : "Verifier rejected · Rework available"}</T>
        <T size="sm" muted>{`Adds ${rw.fixId} (fork of ${rw.authorId}, with the findings as its task) then ${rw.recheckId} (fork of ${rw.verifierId}, waits on the fix).${rw.trigger === "gate" ? ` Reopens ${id} once the recheck finishes.` : ""}`}</T>
        <Field label="Extra guidance for the fix seat (optional)" placeholder="Optional note added to the fix task…" value={note} onChange={setNote} multiline testID="rework-note" />
        <Row>
          <Btn
            label={`Rework: fix & recheck (round ${rw.round} of ${rw.max})`}
            primary
            disabled={busy}
            testID="rework-btn"
            onPress={async () => {
              const ok = await run({ type: "node.rework", flowId: f.id, nodeId: id, ...(note.trim() ? { note: note.trim() } : {}) });
              if (ok) setNote("");
            }}
          />
          {reopenBtn}
        </Row>
        <ErrorText text={err} />
      </Card>
    );
  }
  if (rw.kind === "in_progress") {
    return (
      <Card testID="rework-panel" style={{ borderColor: theme.colors.accent }}>
        <T bold tone={theme.colors.accent}>{`Rework round ${rw.round} of ${rw.max} in progress`}</T>
        <T size="sm" muted>{`Running ${rw.fixId} → ${rw.recheckId}. A second rework cannot start until this pair finishes.`}</T>
      </Card>
    );
  }
  if (rw.kind === "completed") {
    return (
      <Card testID="rework-panel">
        <T bold>{rw.passed ? `Rework round ${rw.round} passed` : `Rework round ${rw.round} rejected`}</T>
        <T size="sm" muted>{rw.passed ? `${rw.recheckId} passed verification.` : `Select ${rw.recheckId} to start round ${rw.round + 1} of ${rw.max}.`}</T>
      </Card>
    );
  }
  if (rw.kind === "capped") {
    return (
      <Card testID="rework-panel" style={{ borderColor: theme.colors.statusDanger }}>
        <T bold tone={theme.colors.statusDanger}>{`Rework limit reached (${rw.rounds} of ${rw.max} rounds)`}</T>
        <T size="sm" muted>{`At most ${rw.max} rework rounds per step (${rw.target}). Fork or follow up manually to continue.`}</T>
        <Row>
          <Btn label={`Rework limit reached (${rw.rounds}/${rw.max})`} disabled testID="rework-capped-btn" onPress={() => {}} />
          {reopenBtn}
        </Row>
        <ErrorText text={err} />
      </Card>
    );
  }
  return isGate ? (
    <Card testID="rework-panel">
      <T bold>Gate rejected</T>
      <T size="sm" muted>{rw.reason}</T>
      <Row>
        <Btn label="Reopen gate" primary disabled={busy} testID="reopen-gate-btn" onPress={() => void run({ type: "node.retry", flowId: f.id, nodeId: id })} />
      </Row>
      <ErrorText text={err} />
    </Card>
  ) : null;
}

function FollowUp({ f, id, onDone }: { f: Flow; id: string; onDone: () => void }) {
  const [pick, setPick] = useState<string>();
  const [text, setText] = useState("");
  const { run, err, busy } = useAct();
  const msg = [pick, text.trim()].filter(Boolean).join("\n");
  return (
    <Card>
      <T bold>{`Follow up with ${id} in the same session`}</T>
      {FOLLOW_UPS.map((o) => <Option key={o} label={o} checked={pick === o} onPress={() => setPick(pick === o ? undefined : o)} />)}
      <Field label={pick ? "Add a note (optional)" : "Or write your own message"} value={text} onChange={setText} multiline testID="followup-text" />
      {msg ? <Outgoing text={msg} /> : <T size="sm" muted>Pick a suggestion or write a message to enable Send.</T>}
      <Btn label={`Send to ${id}`} primary disabled={!msg || busy} onPress={async () => { if (await run({ type: "node.followup", flowId: f.id, nodeId: id, text: msg })) onDone(); }} />
      <ErrorText text={err} />
    </Card>
  );
}

function Fork({ f, id, onDone }: { f: Flow; id: string; onDone: () => void }) {
  const n = f.nodes[id];
  const profiles = [...new Set(Object.values(f.profiles).map((p) => p.id))];
  let next = 0;
  while (f.nodes[`${id}${"abcdefghijklmnopqrstuvwxyz"[next] ?? next}`]) next++;
  const [seatId, setSeatId] = useState(`${id}${"abcdefghijklmnopqrstuvwxyz"[next] ?? next}`);
  const [task, setTask] = useState(n.spec.task);
  const [profile, setProfile] = useState(n.spec.profile ?? profiles[0]);
  const { run, err, busy } = useAct();
  return (
    <Card>
      <T bold>{`Fork ${id} into a new seat`}</T>
      <T size="sm" muted>{`A new agent and session. ${id} keeps its state. The new seat starts from ${id}'s current output; the fork edge is history only.`}</T>
      <Field label="New seat id" value={seatId} onChange={setSeatId} testID="fork-id" />
      <Field label="Task" value={task} onChange={setTask} multiline testID="fork-task" />
      <T size="sm" muted>Profile (pinned in this flow)</T>
      <Row>{profiles.map((p) => <Btn key={p} small role="radio" label={p} selected={profile === p} onPress={() => setProfile(p)} />)}</Row>
      <Btn label={`Fork into ${seatId}`} primary disabled={!seatId || !task.trim() || busy} onPress={async () => {
        if (await run({ type: "node.forked", flowId: f.id, node: { id: seatId, kind: "seat", task: task.trim(), needs: [], forkOf: id, profile, required: true } })) onDone();
      }} />
      <ErrorText text={err} />
    </Card>
  );
}

type Preset = { label: string; report: (id: string, f: Flow) => Report };
const check = (id: string, ok: boolean) => ({ id: `F-${id}-1`, claim: ok ? `${id}: the same checks pass` : `${id}: the edge case still fails`, sources: [], repro: "npm test -- parser", expected: "all pass", actual: ok ? "all pass" : "1 failed: empty input" });
/** Dry-run presets per template role: candidates, judge, verifier, reviewers and the reproducer. */
const ROLE_PRESETS: Record<string, Preset[]> = {
  candidate: [
    { label: "Candidate: checks pass", report: (id) => ({ status: "done", summary: `${id} handles empty input with a guard in parse().`, findings: [check(id, true)] }) },
    { label: "Candidate: a check fails", report: (id) => ({ status: "done", summary: `${id} rewrote the tokenizer; one edge case still fails.`, findings: [check(id, false)] }) },
  ],
  judge: [{ label: "Judge: scores", report: (_id, f) => {
    const cands = Object.values(f.nodes).find((n) => isCandidateGate(f.nodes, n.spec))?.spec.select ?? [];
    return { status: "done", summary: `Recommends ${cands[0] ?? "none"} as the base.`, findings: cands.map((c, k) => ({ id: `F-judge-${c}`, claim: `Candidate ${c}: correctness ${k ? 3 : 5}/5, smallest change ${k ? 2 : 4}/5`, sources: [] })) };
  } }],
  verifier: [
    { label: "Verifier: checks pass", report: (id) => ({ status: "done", summary: "Reran the selected candidate's checks in a clean copy: all pass.", findings: [{ ...check(id, true), verdict: "passed" }] }) },
    { label: "Verifier: a check fails", report: (id) => ({ status: "done", summary: "Reran the selected candidate's checks in a clean copy: one fails.", findings: [{ ...check(id, false), verdict: "rejected" }] }) },
  ],
  reviewer: [
    { label: "Reviewer: 2 findings with repro", report: (id) => ({ status: "done", summary: `${id} ran two probes in its copy.`, findings: [
      { id: `F-${id}-1`, claim: `${id}: empty input throws`, sources: [], repro: "node repro.js ''", expected: "[]", actual: "TypeError: cannot read 'length'" },
      { id: `F-${id}-2`, claim: `${id}: a retry sends twice`, sources: [], repro: "npm test -- retry", expected: "1 send", actual: "2 sends" },
    ] }) },
    { label: "Reviewer: no findings", report: (id) => ({ status: "done", summary: `${id} found nothing it could prove with a run.`, findings: [] }) },
  ],
  reproducer: [{ label: "Reproducer: verdicts", report: (_id, f) => {
    const all = Object.values(f.nodes).filter((n) => n.spec.role?.startsWith("reviewer@")).flatMap((n) => n.findings ?? []);
    const v = ["confirmed", "dismissed", "unconfirmed"] as const;
    return { status: "done", summary: `Reran ${all.length} findings on a clean copy.`, findings: all.map((x, k) => ({ ...x, verdict: v[k % 3], limits: v[k % 3] === "unconfirmed" ? "Fixture unavailable: unverified." : x.limits })) };
  } }],
};

const PRESETS: Preset[] = [
  { label: "Done with 2 findings", report: (id) => ({ status: "done", summary: `${id} found two sourced leads.`, findings: [
    { id: `F-${id}-1`, claim: `${id}: a public registry lists paying buyers of French data.`, sources: ["https://example.org/registry"], limits: "Simulated source." },
    { id: `F-${id}-2`, claim: `${id}: two vendors publish price lists.`, sources: ["https://example.org/prices"], limits: "Prices not verified." },
  ] }) },
  { label: "Done · reject finding", report: (id) => ({ status: "done", summary: `${id} found a failing check.`, findings: [{ ...check(id, false), verdict: "rejected" }] }) },
  { label: "Done with next flow-plan", report: (id, f) => ({
    status: "done",
    summary: [
      `Acceptance complete for ${id}. All checks verified; one follow-up item has a different goal and is drafted below.`,
      "```flow-plan",
      JSON.stringify({
        version: 1,
        goal: `Follow-up after ${f.id}: add telemetry and error alerts`,
        done: "Metrics exported and alert tests pass",
        maxActive: 2,
        nodes: [
          { id: "B1", kind: "seat", profile: "builder", task: "Add structured metrics and alert hooks", needs: [], required: true },
          { id: "accept", kind: "seat", profile: "lead", task: "Verify metrics and alert coverage", needs: ["B1"], required: true },
        ],
      }),
      "```",
    ].join("\n"),
    findings: [{ id: `F-${id}-1`, claim: "Acceptance verified and follow-up flow-plan drafted.", sources: [VALIDATION_WALKTHROUGH] }],
  }) },
  { label: "Question with 2 options", report: (id) => ({ status: "question", question: `${id}: count low-price buyers separately?`, options: ["Yes, as a separate segment", "No, include them"], multi: false }) },
  { label: "Failed", report: () => ({ status: "failed", reason: "Simulated failure: no source reachable." }) },
];

function Simulate({ f, id }: { f: Flow; id: string }) {
  const dev = useRpc(DevTurnRpc);
  const perm = useRpc(DevPermissionRpc);
  const [err, setErr] = useState<string>();
  const presets = [...(ROLE_PRESETS[roleOf(f.plan, f.nodes[id].spec)?.id ?? ""] ?? []), ...PRESETS];
  return (
    <Card testID="simulate">
      <T bold>Simulation · dry run only</T>
      <T size="sm" muted>{`Plays the end of ${id}'s current turn with a fake report. No agent runs.`}</T>
      <Row>
        {presets.map((p) => <Btn key={p.label} small label={`Simulate: ${p.label}`} onPress={async () => {
          setErr(undefined);
          try { const r = await dev({ flowId: f.id, nodeId: id, report: p.report(id, f) }); setErr(r.rejected); } catch (e) { setErr(String(e)); }
        }} />)}
        <Btn small label="Simulate: Permission request" onPress={async () => {
          setErr(undefined);
          try { const r = await perm({ flowId: f.id, nodeId: id }); setErr(r.rejected); } catch (e) { setErr(String(e)); }
        }} />
      </Row>
      <ErrorText text={err} />
    </Card>
  );
}
