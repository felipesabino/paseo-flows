// Merge preview: per-finding decisions (Accept by default), challenges sent back to their seats, exact outgoing text, receipt.
import { useState } from "react";
import { View } from "react-native";
import type { Flow, MergeDecision } from "../shared/domain";
import { composeDelivery, mergeBasis } from "../shared/delivery";
import { Btn, Card, ErrorText, Field, Option, Outgoing, Row, StatusLabel, T, newKey, useAct } from "./ui";
import { Reconcile } from "./reconcile";

const DECISIONS: MergeDecision[] = ["accept", "defer", "reject", "challenge"];
const CHALLENGES = ["Show the primary source, or downgrade the claim to unverified.", "Find a second independent source.", "Explain why the conflicting finding is wrong."];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

const findingsOf = (f: Flow, basis: Record<string, number>) => Object.keys(basis).flatMap((s) => (f.nodes[s].findings ?? []).map((x) => ({ seat: s, x })));

/** Starts a server preview with every finding of the basis set to Accept, keeping earlier choices for findings still present. */
export function usePreview(f: Flow, onPreviewed: (mergeId: string) => void) {
  const { run, err, busy } = useAct();
  const start = async (keep: Record<string, MergeDecision> = {}) => {
    const decisions = Object.fromEntries(findingsOf(f, mergeBasis(f)).map(({ x }) => [x.id, keep[x.id] ?? "accept"]));
    const mergeId = `m-${newKey()}`;
    if (await run({ type: "merge.previewed", flowId: f.id, mergeId, decisions })) onPreviewed(mergeId);
  };
  return { start, err, busy };
}

export function MergePanel({ f, mergeId, onPreviewed, onClose }: { f: Flow; mergeId: string; onPreviewed: (id: string) => void; onClose: () => void }) {
  const m = f.merges[mergeId];
  const [choice, setDec] = useState<Record<string, MergeDecision>>({});
  const [why, setWhy] = useState<Record<string, string>>({});
  const { run, err, busy } = useAct();
  const again = usePreview(f, onPreviewed);
  if (!m) return <T muted>Preparing the preview…</T>;
  const done = m.status === "delivered" || m.status === "sending" || m.status === "uncertain" || m.status === "failed";
  const list = findingsOf(f, m.basis);
  const dec: Record<string, MergeDecision> = Object.fromEntries(list.map(({ x }) => [x.id, choice[x.id] ?? m.decisions[x.id] ?? "accept"]));
  const missing = Object.values(f.nodes).filter((n) => n.spec.kind === "seat" && !(n.spec.id in m.basis) && n.status !== "done");
  const challenged = list.filter(({ x }) => dec[x.id] === "challenge");
  const bySeat: Record<string, string[]> = {};
  for (const { seat, x } of challenged) (bySeat[seat] ??= []).push(`[${x.id}] ${why[x.id]?.trim() ?? ""}`);
  const unanswered = challenged.filter(({ x }) => !why[x.id]?.trim()).map(({ x }) => x.id);
  // One follow-up per seat: a second one would replace or collide with the first.
  const followups = Object.entries(bySeat).map(([seat, lines]) => ({ seat, text: `Challenge from the merge review:\n${lines.join("\n")}` }));
  const send = async () => {
    let id = mergeId;
    if (list.some(({ x }) => dec[x.id] !== m.decisions[x.id])) {
      // merge.confirmed sends the decisions fixed at preview time, so changed decisions need a fresh preview first.
      id = `m-${newKey()}`;
      if (!(await run({ type: "merge.previewed", flowId: f.id, mergeId: id, decisions: dec }))) return;
      onPreviewed(id);
    }
    if (!(await run({ type: "merge.confirmed", flowId: f.id, mergeId: id }))) return;
    for (const fu of followups) await run({ type: "node.followup", flowId: f.id, nodeId: fu.seat, text: fu.text });
  };
  return (
    <View style={{ gap: 12 }} testID="merge-panel">
      <Row style={{ justifyContent: "space-between" }}>
        <T size="lg" bold>{`Merge preview · basis ${Object.entries(m.basis).map(([s, r]) => `${s} r${r}`).join(", ")}`}</T>
        <Btn small label="Close merge" onPress={onClose} />
      </Row>
      {m.status === "stale" ? (
        <Card testID="merge-stale">
          <T bold>Preview is stale.</T>
          <T>A branch in this preview delivered a newer revision. Nothing was sent.</T>
          <Btn label="Review again" primary disabled={again.busy} onPress={() => again.start(dec)} />
          <ErrorText text={again.err} />
        </Card>
      ) : null}
      {m.status === "delivered" ? <Card testID="merge-receipt"><T bold>Delivered to the origin chat.</T><T size="sm" mono>{`Receipt: ${m.receipt}`}</T>{followups.length ? <T size="sm" muted>{`Challenges sent to ${followups.map((x) => x.seat).join(", ")}.`}</T> : null}</Card> : null}
      {m.status === "sending" ? <T>Sending to the origin chat…</T> : null}
      {m.status === "uncertain" ? <T>Delivery receipt missing. Not resent; Flows checks whether it arrived.</T> : null}
      {m.status === "uncertain" && m.opKey ? <Reconcile f={f} opKey={m.opKey} what="merge delivery" /> : null}
      {m.status === "failed" ? <T>Delivery failed. Review the merge again to retry.</T> : null}
      <T bold>Included</T>
      {Object.entries(m.basis).map(([s, r]) => (
        <View key={s} style={{ gap: 6 }}>
          <Row><T bold>{`${s} · r${r}`}</T><StatusLabel status={f.nodes[s].status} /></Row>
          {(f.nodes[s].findings ?? []).map((x) => (
            <Card key={x.id} testID={`finding-${x.id}`}>
              <T size="sm" mono muted>{x.id}</T>
              <T>{x.claim}</T>
              <T size="sm" muted>{`Sources: ${x.sources.join(", ") || "none"}${x.limits ? ` · Limits: ${x.limits}` : ""}`}</T>
              <Row>
                {DECISIONS.map((d) => <Btn key={d} small role="radio" a11y={`${cap(d)} ${x.id}`} label={cap(d)} selected={dec[x.id] === d} disabled={done || m.status === "stale"} onPress={() => setDec({ ...choice, [x.id]: d })} />)}
              </Row>
              {dec[x.id] === "challenge" && !done ? (
                <View style={{ gap: 6 }}>
                  <T size="sm" muted>{`Reply sent to ${s} in its own session`}</T>
                  {CHALLENGES.map((c) => <Option key={c} label={c} checked={why[x.id] === c} onPress={() => setWhy({ ...why, [x.id]: c })} />)}
                  <Field label="Or write your own" value={CHALLENGES.includes(why[x.id] ?? "") ? "" : why[x.id] ?? ""} onChange={(v) => setWhy({ ...why, [x.id]: v })} multiline />
                </View>
              ) : null}
            </Card>
          ))}
        </View>
      ))}
      {missing.length ? <T muted>{`Not included yet: ${missing.map((n) => `${n.spec.id} (${n.status})`).join(", ")}. They stay open for a later merge.`}</T> : null}
      <T bold>{`Exact outgoing message to the origin chat ${f.origin.agentId}`}</T>
      <Outgoing testID="merge-outgoing" text={composeDelivery(f, m.basis, dec)} />
      {followups.map((fu) => <View key={fu.seat} style={{ gap: 4 }}><T bold>{`Then to ${fu.seat}`}</T><Outgoing text={fu.text} /></View>)}
      {!done && m.status !== "stale" ? (
        <>
          {unanswered.length ? <T size="sm" muted>{`Pick or write a challenge reply for ${unanswered.join(", ")}.`}</T> : null}
          <Btn label="Send merge" primary disabled={busy || unanswered.length > 0} onPress={send} />
        </>
      ) : null}
      <ErrorText text={err} />
    </View>
  );
}
