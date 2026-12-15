// Delivery history: read-only view of automatic merge deliveries.
import { View } from "react-native";
import type { Flow } from "../shared/domain";
import { composeDelivery } from "../shared/delivery";
import { Btn, Card, Outgoing, Row, StatusLabel, T } from "./ui";
import { Reconcile } from "./reconcile";

const findingsOf = (f: Flow, basis: Record<string, number>) => Object.keys(basis).flatMap((s) => (f.nodes[s].findings ?? []).map((x) => ({ seat: s, x })));

export function MergePanel({ f, mergeId, onClose }: { f: Flow; mergeId: string; onClose: () => void }) {
  const m = f.merges[mergeId];
  if (!m) return <T muted>Preparing delivery…</T>;
  const list = findingsOf(f, m.basis);
  const missing = Object.values(f.nodes).filter((n) => n.spec.kind === "seat" && !(n.spec.id in m.basis) && n.status !== "done");
  return (
    <View style={{ gap: 12 }} testID="merge-panel">
      <Row style={{ justifyContent: "space-between" }}>
        <T size="lg" bold>{`Delivery · basis ${Object.entries(m.basis).map(([s, r]) => `${s} r${r}`).join(", ")}`}</T>
        <Btn small label="Close" onPress={onClose} />
      </Row>
      {m.status === "stale" ? <Card testID="merge-stale"><T bold>Stale.</T><T>A seat produced a newer revision. A new delivery supersedes this one.</T></Card> : null}
      {m.status === "delivered" ? <Card testID="merge-receipt"><T bold>Delivered to the origin chat.</T><T size="sm" mono>{`Receipt: ${m.receipt}`}</T></Card> : null}
      {m.status === "sending" ? <T>Sending to the origin chat…</T> : null}
      {m.status === "uncertain" ? <T>Delivery receipt missing. Not resent; Flows checks whether it arrived.</T> : null}
      {m.status === "uncertain" && m.opKey ? <Reconcile f={f} opKey={m.opKey} what="merge delivery" /> : null}
      {m.status === "failed" ? <T>Delivery failed. A new seat output triggers a retry.</T> : null}
      <T bold>Included</T>
      {Object.entries(m.basis).map(([s, r]) => (
        <View key={s} style={{ gap: 6 }}>
          <Row><T bold>{`${s} · r${r}`}</T><StatusLabel status={f.nodes[s].status} /></Row>
          {(f.nodes[s].findings ?? []).map((x) => (
            <Card key={x.id} testID={`finding-${x.id}`}>
              <T size="sm" mono muted>{x.id}</T>
              <T>{x.claim}</T>
              <T size="sm" muted>{`Sources: ${x.sources.join(", ") || "none"}${x.limits ? ` · Limits: ${x.limits}` : ""}`}</T>
              <T size="sm" muted>{`Decision: ${m.decisions[x.id] ?? "accept"}`}</T>
            </Card>
          ))}
        </View>
      ))}
      {missing.length ? <T muted>{`Not included yet: ${missing.map((n) => `${n.spec.id} (${n.status})`).join(", ")}.`}</T> : null}
      <T bold>{`Outgoing message to ${f.origin.agentId}`}</T>
      <Outgoing testID="merge-outgoing" text={composeDelivery(f, m.basis, m.decisions)} />
    </View>
  );
}
