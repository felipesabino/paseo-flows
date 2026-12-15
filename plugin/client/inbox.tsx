// Inbox: every open agent question and gate across flows, plus flows with findings ready to merge.
import { useState } from "react";
import { View } from "react-native";
import type { Action, Flow } from "../shared/domain";
import { openBlockers } from "../shared/domain";
import { mergeBasis } from "../shared/delivery";
import { blinded, isCandidateGate, VALIDATION_WALKTHROUGH } from "../shared/templates";
import { ONLY_THIS_CANDIDATE } from "./arena";
import { Btn, Card, ErrorText, Field, Option, Outgoing, Row, T, useAct, useUi } from "./ui";

export const openActions = (flows: Record<string, Flow>) =>
  Object.values(flows).flatMap((f) => Object.values(f.actions).filter((a) => a.status === "open").map((a) => ({ f, a })));
const mergeItems = (flows: Record<string, Flow>) => Object.values(flows).filter((f) => f.state !== "cancelled" && Object.keys(mergeBasis(f)).length);
/** Open questions, gates and permissions plus flows with findings to merge: the tab and the header count the same items. */
export const inboxCount = (flows: Record<string, Flow>) => openActions(flows).length + mergeItems(flows).length;

export function Inbox({ onOpenFlow, onReviewMerge }: { onOpenFlow: (flowId: string, nodeId?: string) => void; onReviewMerge: (flowId: string) => void }) {
  const { snap } = useUi();
  const items = openActions(snap.flows);
  const merges = mergeItems(snap.flows);
  return (
    <View style={{ gap: 12 }}>
      <T size="lg" bold>{`Inbox · ${items.length + merges.length} need${items.length + merges.length === 1 ? "s" : ""} you`}</T>
      {items.map(({ f, a }) => a.blocker ? <BlockerCard key={`${f.id}/${a.id}`} f={f} a={a} onOpenFlow={onOpenFlow} /> : a.permission ? <Permission key={`${f.id}/${a.id}`} f={f} a={a} onOpenFlow={onOpenFlow} /> : <Answer key={`${f.id}/${a.id}`} f={f} a={a} onOpenFlow={onOpenFlow} />)}
      {merges.map((f) => {
        const b = mergeBasis(f);
        return (
          <Card key={`merge-${f.id}`} testID={`inbox-merge-${f.id}`}>
            <T size="sm" muted>{`${f.id} › Merge preview`}</T>
            <T>{`Merge decision: new findings from ${Object.keys(b).join(", ")}.`}</T>
            <T size="sm" muted>{`Goes to the origin chat ${f.origin.agentId} only after your review.`}</T>
            <Btn label="Review merge" primary onPress={() => onReviewMerge(f.id)} />
          </Card>
        );
      })}
      {!items.length && !merges.length ? <T muted>Nothing needs you.</T> : null}
    </View>
  );
}

/** A tool permission the seat's session waits on. Allow or Deny goes to that session once; a note goes with Deny. */
export function Permission({ f, a, onOpenFlow }: { f: Flow; a: Action; onOpenFlow?: (flowId: string, nodeId?: string) => void }) {
  const [note, setNote] = useState("");
  const { run, err, busy } = useAct();
  const send = (behavior: "allow" | "deny") => run({ type: "permission.answered", flowId: f.id, actionId: a.id, version: a.version, behavior, ...(behavior === "deny" && note.trim() ? { message: note.trim() } : {}) });
  return (
    <Card testID={`inbox-${f.id}-${a.id}`}>
      <T size="sm" muted>{`${f.id} › ${a.nodeId} · agent ${a.permission!.agentId} · permission${a.version > 1 ? ` v${a.version}` : ""}`}</T>
      <T bold>{a.question}</T>
      <T size="sm" muted>The session is paused on this tool call. You can also answer it in the Paseo chat; Flows then closes this request.</T>
      <Field label="Note sent with Deny (optional)" value={note} onChange={setNote} multiline testID={`deny-note-${a.id}`} />
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Btn label="Allow" primary disabled={busy} onPress={() => send("allow")} />
        <Btn label="Deny" disabled={busy} onPress={() => send("deny")} />
        {onOpenFlow ? <Btn label="Show in flow" onPress={() => onOpenFlow(f.id, a.nodeId)} /> : null}
      </View>
      <ErrorText text={err} />
    </Card>
  );
}

/** A blocker: release actions stop until a check proves it resolved. Recheck runs the check now; Stop the release asks once more. */
export function BlockerCard({ f, a, onOpenFlow }: { f: Flow; a: Action; onOpenFlow?: (flowId: string, nodeId?: string) => void }) {
  const [confirm, setConfirm] = useState(false);
  const { run, err, busy } = useAct();
  const send = (choice: string) => run({ type: "action.answered", flowId: f.id, actionId: a.id, version: a.version, choice, text: "" });
  return (
    <Card testID={`blocker-${a.id}`}>
      <T size="sm" muted>{`${f.id} › ${a.nodeId} · release blocked`}</T>
      <T bold>{a.question}</T>
      <T size="sm" muted>Recheck runs the step's check now. Only a check that proves the problem is gone clears it. Stop the release cancels every release step not done yet; remote work needs its own cancellation.</T>
      {a.resolution ? <T size="sm" muted>{a.resolution}</T> : null}
      <Row>
        <Btn label="Recheck now" primary disabled={busy} onPress={() => send("Recheck now")} />
        {confirm ? <Btn label="Confirm: stop the release" disabled={busy} onPress={() => send("Stop the release")} /> : <Btn label="Stop the release" disabled={busy} onPress={() => setConfirm(true)} />}
        {confirm ? <Btn label="Keep it" onPress={() => setConfirm(false)} /> : null}
        {onOpenFlow ? <Btn label="Show in flow" onPress={() => onOpenFlow(f.id, a.nodeId)} /> : null}
      </Row>
      <ErrorText text={err} />
    </Card>
  );
}

function Answer({ f, a, onOpenFlow }: { f: Flow; a: Action; onOpenFlow: (flowId: string, nodeId?: string) => void }) {
  const [picks, setPicks] = useState<string[]>([]);
  const [text, setText] = useState("");
  const { run, err, busy } = useAct();
  const gate = f.nodes[a.nodeId]?.spec.kind === "gate";
  const hasSelect = gate && !!f.nodes[a.nodeId].spec.select?.length;
  const candidateSelect = hasSelect && isCandidateGate(f.nodes, f.nodes[a.nodeId].spec);
  const decisionSelect = hasSelect && !candidateSelect;
  const blocked = gate && openBlockers(f).length > 0;
  const attempt = f.attempts[a.attemptId];
  const choice = picks.join(", ") || undefined;
  const sent = [choice, text.trim()].filter(Boolean).join("\n"); // what the engine sends to the same session
  const send = (c?: string) => run({ type: "action.answered", flowId: f.id, actionId: a.id, version: a.version, choice: c, text: text.trim() });
  return (
    <Card testID={`inbox-${f.id}-${a.id}`}>
      <T size="sm" muted>{`${f.id} › ${a.nodeId}${attempt ? ` · attempt ${attempt.n} · agent ${attempt.agentId ?? "?"}` : ""} · ${decisionSelect ? "decision gate" : "question"} v${a.version}`}</T>
      <T bold>{candidateSelect ? `Selection: ${a.question}` : decisionSelect ? `Decision: ${a.question}` : gate ? `Approval: ${a.question}` : a.question}</T>
      {candidateSelect ? (
        <>
          <T size="sm" muted>Candidates by blind label. Compare them in the flow first. Your pick is the only way a candidate goes on: a separate seat then verifies it.</T>
          <View accessibilityRole="radiogroup" style={{ gap: 6 }}>
            {a.options.filter((o) => o !== "Reject").map((o) => <Option key={o} label={`Candidate ${o}`} checked={picks[0] === o} onPress={() => setPicks(picks[0] === o ? [] : [o])} />)}
          </View>
          <Field label="Note (optional)" value={text} onChange={setText} multiline />
          <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
            <Btn label={picks[0] ? `Pick ${picks[0]}` : "Pick a candidate"} primary disabled={!picks[0] || busy} onPress={() => send(picks[0])} />
            <Btn label="No winner" disabled={busy} onPress={() => send("Reject")} />
            <Btn label="Compare in flow" onPress={() => onOpenFlow(f.id)} />
          </View>
        </>
      ) : decisionSelect ? (
        <>
          {blocked ? <T>{f.nodes[a.nodeId].reason ?? "Release blocked."}</T> : null}
          <T size="sm" muted>{a.question.includes(VALIDATION_WALKTHROUGH) ? `Complete human validation with ${VALIDATION_WALKTHROUGH}, review open decisions, then pick one option.` : "Review upstream evidence and pick one option."}</T>
          <View accessibilityRole="radiogroup" style={{ gap: 6 }}>
            {a.options.filter((o) => o !== "Reject").map((o) => <Option key={o} label={o} checked={picks[0] === o} onPress={() => setPicks(picks[0] === o ? [] : [o])} />)}
          </View>
          <Field label="Note (optional)" value={text} onChange={setText} multiline />
          <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
            <Btn label={picks[0] ? `Choose: ${picks[0]}` : "Pick a decision"} primary disabled={!picks[0] || busy || blocked} onPress={() => send(picks[0])} />
            <Btn label="Reject" disabled={busy} onPress={() => send("Reject")} />
            <Btn label="Show in flow" onPress={() => onOpenFlow(f.id, a.nodeId)} />
          </View>
        </>
      ) : gate ? (
        <>
          {blocked ? <T>{f.nodes[a.nodeId].reason ?? "Release blocked."}</T> : null}
          <Field label="Note (optional)" value={text} onChange={setText} multiline />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Btn label="Approve" primary disabled={busy || blocked} onPress={() => send("Approve")} />
            <Btn label="Reject" disabled={busy} onPress={() => send("Reject")} />
          </View>
        </>
      ) : (
        <>
          {a.options.length ? <T size="sm" muted>{a.multi ? "Pick any that apply" : "Pick one"}</T> : null}
          <View accessibilityRole={a.multi ? undefined : "radiogroup"} style={{ gap: 6 }}>
            {a.options.map((o) => (
              <Option key={o} label={o} multi={a.multi} checked={picks.includes(o)}
                onPress={() => setPicks(a.multi ? (picks.includes(o) ? picks.filter((x) => x !== o) : [...picks, o]) : picks[0] === o ? [] : [o])} />
            ))}
          </View>
          <Field label={a.options.length ? (picks.length ? "Add a note (optional)" : "Or write your own answer") : "Your answer"} value={text} onChange={setText} multiline testID={`answer-text-${a.id}`} />
          {blinded(f, a.nodeId) ? <T size="sm" bold>{`Candidate ${a.nodeId} (blind). ${ONLY_THIS_CANDIDATE}`}</T> : null}
          {sent ? <><T size="sm" muted>{`Sends to ${a.nodeId} in the same session only:`}</T><Outgoing text={sent} /></> : <T size="sm" muted>Pick an option or write an answer to enable Send.</T>}
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Btn label={`Send to ${a.nodeId}`} primary disabled={!sent || busy} onPress={() => send(choice)} />
            <Btn label="Show in flow" onPress={() => onOpenFlow(f.id, a.nodeId)} />
          </View>
        </>
      )}
      <ErrorText text={err} />
    </Card>
  );
}
