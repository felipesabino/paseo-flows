// Plan preview for a draft: edit tasks, profiles, max at once; remove or restore branches; launch.
import { useRpc } from "@getpaseo/plugin/client";
import { useState } from "react";
import { View } from "react-native";
import type { Plan } from "../shared/domain";
import { DeleteDraftRpc, type DraftView, LaunchRpc } from "../shared/rpc";
import { finalPlan } from "./plan-model";
import { Btn, Card, ErrorText, Field, Row, T, useUi } from "./ui";


export function PlanPreview({ draft, onLaunched, onDeleted }: { draft: DraftView; onLaunched: (flowId: string) => void; onDeleted: () => void }) {
  if (draft.status === "launched") return <Card><T>This plan was launched.</T></Card>;
  return (
    <View style={{ gap: 12 }}>
      {draft.status === "requested" ? <Card><T bold>Waiting for the origin chat to propose a plan</T><T muted>{`Asked ${draft.origin.agentId}: ${draft.goal}`}</T></Card>
        : draft.status === "invalid" || !draft.plan ? <Card><T bold>The proposed plan is invalid</T><T>{draft.error ?? "No plan was received."}</T></Card>
        : <Editor draft={draft} plan={draft.plan} onLaunched={onLaunched} />}
      <DeleteDraft draft={draft} onDeleted={onDeleted} />
    </View>
  );
}

/** Deleting a draft asks first; nothing ran from it, so nothing else changes. */
function DeleteDraft({ draft, onDeleted }: { draft: DraftView; onDeleted: () => void }) {
  const del = useRpc(DeleteDraftRpc);
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState<string>();
  if (!confirm) return <Row><Btn small label="Delete draft" onPress={() => setConfirm(true)} testID="delete-draft" /></Row>;
  return (
    <Card>
      <View accessibilityRole="alert"><T bold>{`Delete ${draft.id}?`}</T><T>Nothing ran from this draft. The plan text is lost.</T></View>
      <Row>
        <Btn small primary label="Yes, delete the draft" onPress={async () => {
          setErr(undefined);
          try { const r = await del({ draftId: draft.id }); if (r.deleted) onDeleted(); else setErr(r.rejected); } catch (e) { setErr(String(e)); }
        }} />
        <Btn small label="Keep it" onPress={() => setConfirm(false)} />
      </Row>
      <ErrorText text={err} />
    </Card>
  );
}

function Editor({ draft, plan: initial, onLaunched }: { draft: DraftView; plan: Plan; onLaunched: (flowId: string) => void }) {
  const { snap } = useUi();
  const launch = useRpc(LaunchRpc);
  const [plan, setPlan] = useState(initial);
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const profiles = [...new Set(snap.profiles.map((p) => p.id))];
  const edit = (id: string, patch: Partial<Plan["nodes"][number]>) => setPlan({ ...plan, nodes: plan.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) });
  const seats = plan.nodes.filter((n) => n.kind === "seat");
  const active = seats.filter((n) => !removed.has(n.id));
  const out = finalPlan(plan, removed);
  return (
    <View style={{ gap: 12 }} testID="plan-preview">
      <Card>
        <T size="sm" muted>{`Draft plan from ${draft.origin.agentId} · nothing runs until you press Launch`}</T>
        <T bold>{plan.goal}</T>
        <T muted>{`Done when: ${plan.done}`}</T>
      </Card>
      <Card>
        <T bold>{`Seats · ${active.length} of ${seats.length} active · edits change the draft only`}</T>
        {plan.nodes.map((n) => n.kind !== "seat" ? (
          <T key={n.id} muted>{`${n.id} · ${n.kind} · ${n.task}${out.nodes.find((x) => x.id === n.id)?.needs.length ? ` · after ${out.nodes.find((x) => x.id === n.id)!.needs.join(", ")}` : ""}`}</T>
        ) : (
          <Card key={n.id} testID={`plan-seat-${n.id}`}>
            <Row style={{ justifyContent: "space-between" }}>
              <T bold>{n.id}</T>
              <Btn small label={removed.has(n.id) ? "Restore" : "Remove"} a11y={`${removed.has(n.id) ? "Restore" : "Remove"} ${n.id}`} onPress={() => { const r = new Set(removed); r.has(n.id) ? r.delete(n.id) : r.add(n.id); setRemoved(r); }} />
            </Row>
            {removed.has(n.id) ? <T size="sm" muted>Removed from this plan and from every step that waited on it. Restore brings it back.</T> : (
              <>
                <Field label={`Task for ${n.id}`} value={n.task} onChange={(task) => edit(n.id, { task })} multiline />
                <T size="sm" muted>Profile</T>
                <Row>{profiles.map((p) => <Btn key={p} small role="radio" a11y={`${n.id} profile ${p}`} label={p} selected={n.profile === p} onPress={() => edit(n.id, { profile: p })} />)}</Row>
              </>
            )}
          </Card>
        ))}
      </Card>
      <Card>
        <T bold>Limits</T>
        <Row>
          <T>Max seats at once</T>
          <Btn small label="−" a11y="Fewer seats at once" disabled={plan.maxActive <= 1} onPress={() => setPlan({ ...plan, maxActive: plan.maxActive - 1 })} />
          <T bold>{String(plan.maxActive)}</T>
          <Btn small label="+" a11y="More seats at once" disabled={plan.maxActive >= 8} onPress={() => setPlan({ ...plan, maxActive: plan.maxActive + 1 })} />
          <T size="sm" muted>{active.length > plan.maxActive ? `${active.length - plan.maxActive} branch(es) will queue.` : "No branch will queue."}</T>
        </Row>
        <T size="sm" muted>First human gate: the merge preview, before anything reaches the origin chat.</T>
      </Card>
      <Row>
        <Btn label="Launch" primary disabled={!active.length || busy || active.some((n) => !n.task.trim())} onPress={async () => {
          setErr(undefined); setBusy(true);
          try { const r = await launch({ draftId: draft.id, plan: out }); if (r.rejected) setErr(r.rejected); else if (r.flowId) onLaunched(r.flowId); }
          catch (e) { setErr(String(e)); } finally { setBusy(false); }
        }} />
        {!active.length ? <T size="sm" muted>Restore at least one branch to launch.</T> : null}
      </Row>
      <ErrorText text={err} />
    </View>
  );
}
