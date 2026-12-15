// Plan preview for a draft: edit tasks, profiles, max at once; remove or restore branches; launch.
import { useAgent, useRpc } from "@getpaseo/plugin/client";
import { useEffect, useState } from "react";
import { View } from "react-native";
import type { Plan } from "../shared/domain";
import { DeleteDraftRpc, type DraftView, LaunchRpc, type ScriptView, ScriptsRpc } from "../shared/rpc";
import { finalPlan } from "./plan-model";
import { admitPlan, hostCaps, LATEST, MANAGED_LAUNCHES, TEMPLATES, TemplateRefusal, VALIDATION_WALKTHROUGH } from "../shared/templates";
import { latestProfiles } from "../shared/profiles";
import { isEnabled } from "../shared/domain";
import { seatMode } from "../shared/modes";
import { Btn, Card, ErrorText, Field, Outgoing, Row, T, useUi } from "./ui";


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
  const [kind, setKind] = useState<"research" | keyof typeof LATEST>("research");
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [err, setErr] = useState<string>();
  const pickTemplate = (k: typeof kind) => {
    setKind(k);
    setRemoved(new Set());
    try {
      setPlan(k === "research" ? initial : TEMPLATES[LATEST[k]]({ goal: initial.goal, seed: draft.id, profiles: snap.profiles }));
      setErr(undefined);
    } catch (e) {
      // A template with no enabled profile for a seat refuses: keep the current plan and say why.
      if (e instanceof TemplateRefusal) setErr(e.message);
      else throw e;
    }
  };
  const [busy, setBusy] = useState(false);
  // Disabled profiles are not offered; a seat already on one is refused by the plan check.
  const profiles = latestProfiles(snap.profiles).filter(isEnabled).map((p) => p.id);
  const origin = useAgent(draft.origin.agentId, (a) => ({ provider: a.provider, modeId: a.currentModeId }), (x, y) => x?.provider === y?.provider && x?.modeId === y?.modeId);
  const seatProfile = (id: string) => latestProfiles(snap.profiles).find((p) => p.id === id);
  // Arena candidates share one brief: a task edit applies to all of them.
  const group = (id: string) => plan.nodes.find((n) => n.id === id)?.group;
  const edit = (id: string, patch: Partial<Plan["nodes"][number]>) => setPlan({ ...plan, nodes: plan.nodes.map((n) => (n.id === id ? { ...n, ...patch } : patch.task != null && n.group === "candidates" && group(id) === "candidates" ? { ...n, task: patch.task } : n)) });
  const seats = plan.nodes.filter((n) => n.kind === "seat");
  const active = seats.filter((n) => !removed.has(n.id));
  const out = finalPlan(plan, removed);
  const check = admitPlan(out, snap.profiles, hostCaps(snap.dry, !!draft.origin.cwd)); // the server also checks it is a git checkout
  const scripts = useScripts(draft.id, plan);
  const waits = plan.nodes.filter((n) => n.kind === "adapter");
  const addWait = (name: string) => {
    let k = 1;
    while (plan.nodes.some((n) => n.id === `W${k}`)) k++;
    setPlan({ ...plan, nodes: [...plan.nodes, { id: `W${k}`, kind: "adapter", adapter: { script: name, args: [] }, task: `Wait for ${name}`, needs: [], required: true }] });
  };
  return (
    <View style={{ gap: 12 }} testID="plan-preview">
      <Card>
        <T size="sm" muted>{`Draft plan from ${draft.origin.agentId} · nothing runs until you press Launch`}</T>
        <T bold>{plan.goal}</T>
        <T muted>{`The whole flow is done when: ${plan.done}`}</T>
      </Card>
      <Card testID="plan-template">
        <T bold>Template</T>
        <Row>
          {(["research", "arena", "interrogate", "decision"] as const).map((k) => <Btn key={k} small role="radio" label={k === "research" ? "Research (as proposed)" : k === "arena" ? `Arena (${LATEST.arena})` : k === "interrogate" ? `Interrogate (${LATEST.interrogate})` : `Decision (${LATEST.decision})`} selected={kind === k} onPress={() => pickTemplate(k)} testID={`template-${k}`} />)}
        </Row>
        <T size="sm" muted>{kind === "arena" ? "Candidates do the same task in separate copies, a judge compares them by blind label, you pick the winner, and a separate seat verifies it."
          : kind === "interrogate" ? "Reviewers try to break the work under different hypotheses in disposable copies; one seat reruns every finding on a clean copy. No fixes: a fix needs a new task."
          : kind === "decision" ? `Work seat, an acceptance seat that drafts a next flow-plan for different-goal follow-ups, and an end-of-flow decision gate linking ${VALIDATION_WALKTHROUGH} with selectable outcomes.`
          : "The plan the origin chat proposed."}</T>
        {plan.roles?.length ? <T size="sm" muted>{`Pinned roles: ${plan.roles.map((r) => `${r.id}@v${r.v}`).join(", ")}`}</T> : null}
      </Card>
      <Card testID="plan-check">
        <T bold>{`Plan check · ${out.nodes.filter((n) => n.kind === "seat").length} launches of a budget of ${Math.min(out.launchBudget, MANAGED_LAUNCHES)} (operator limit ${MANAGED_LAUNCHES})`}</T>
        {check.errors.map((e) => <T key={e} bold>{`Refused: ${e}`}</T>)}
        {check.warnings.map((w) => <T key={w} size="sm" muted>{`Warning: ${w}`}</T>)}
        {!check.errors.length && !check.warnings.length ? <T size="sm" muted>Budget, roles, isolation and capabilities pass.</T> : null}
      </Card>
      <Card>
        <T bold>{`Seats · ${active.length} of ${seats.length} active · edits change the draft only`}</T>
        {plan.nodes.map((n) => n.kind === "adapter" ? null : n.kind !== "seat" ? (
          <T key={n.id} muted>{`${n.id} · ${n.kind} · ${n.task}${n.select?.length ? ` · options: ${n.select.join(", ")}` : ""}${out.nodes.find((x) => x.id === n.id)?.needs.length ? ` · after ${out.nodes.find((x) => x.id === n.id)!.needs.join(", ")}` : ""}`}</T>
        ) : (
          <Card key={n.id} testID={`plan-seat-${n.id}`}>
            <Row style={{ justifyContent: "space-between" }}>
              <T bold>{n.id}</T>
              <Btn small label={removed.has(n.id) ? "Restore" : "Remove"} a11y={`${removed.has(n.id) ? "Restore" : "Remove"} ${n.id}`} onPress={() => { const r = new Set(removed); r.has(n.id) ? r.delete(n.id) : r.add(n.id); setRemoved(r); }} />
            </Row>
            {removed.has(n.id) ? <T size="sm" muted>Removed from this plan and from every step that waited on it. Restore brings it back.</T> : (
              <>
                {n.role ? <T size="sm" muted>{`Role ${n.role}${n.group === "candidates" ? " · same brief for every candidate" : ""}`}</T> : null}
                <Field label={`Task for ${n.id}`} value={n.task} onChange={(task) => edit(n.id, { task })} multiline />
                {n.done ? <T size="sm" muted>{`Step done when: ${n.done}`}</T> : null}
                <T size="sm" muted>Profile</T>
                <Row>{profiles.map((p) => <Btn key={p} small role="radio" a11y={`${n.id} profile ${p}`} label={p} selected={n.profile === p} onPress={() => edit(n.id, { profile: p })} />)}</Row>
                <T size="sm" muted>{`Permissions: ${seatMode(origin ?? undefined, seatProfile(n.profile ?? "")?.provider ?? "").text}`}</T>
                {seatProfile(n.profile ?? "")?.access === "webAndOwnReports" ? <T size="sm" muted>Web: pre-approved (web search and web fetch)</T> : null}
              </>
            )}
          </Card>
        ))}
      </Card>
      <Card testID="plan-waits">
        <T bold>{`Script waits · ${waits.filter((n) => !removed.has(n.id)).length}`}</T>
        <T size="sm" muted>A wait runs a script committed in the origin workspace's .paseo/flows/scripts folder, with no model. Exit 0 is done, 75 is not yet, anything else fails. Read it before you launch: it runs on this machine.</T>
        {waits.map((n) => <ScriptCard key={n.id} id={n.id} name={typeof n.adapter === "object" ? n.adapter.script : String(n.adapter)} info={scripts.find((s) => typeof n.adapter === "object" && s.name === n.adapter.script)} removed={removed.has(n.id)}
          onToggle={() => { const r = new Set(removed); r.has(n.id) ? r.delete(n.id) : r.add(n.id); setRemoved(r); }} />)}
        <Row>
          {scripts.filter((s) => s.ok).map((s) => <Btn key={s.name} small label={`Add wait: ${s.name}`} onPress={() => addWait(s.name)} testID={`add-wait-${s.name}`} />)}
          {!scripts.some((s) => s.ok) ? <T size="sm" muted>No committed script found in the origin workspace.</T> : null}
        </Row>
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
        <Btn label="Launch" primary disabled={!out.nodes.length || busy || check.errors.length > 0 || active.some((n) => !n.task.trim())} onPress={async () => {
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

/** Scripts the draft may use: the folder's committed scripts plus the ones the plan names. */
function useScripts(draftId: string, plan: Plan) {
  const get = useRpc(ScriptsRpc);
  const [list, setList] = useState<ScriptView[]>([]);
  const names = plan.nodes.flatMap((n) => (typeof n.adapter === "object" ? [n.adapter.script] : []));
  const key = names.join(",");
  useEffect(() => { void get({ draftId, names }).then((r) => setList(r.scripts), () => setList([])); }, [draftId, key]);
  return list;
}

function ScriptCard({ id, name, info, removed, onToggle }: { id: string; name: string; info?: ScriptView; removed: boolean; onToggle: () => void }) {
  return (
    <Card testID={`plan-wait-${id}`}>
      <Row style={{ justifyContent: "space-between" }}>
        <T bold>{`${id} · script ${name}`}</T>
        <Btn small label={removed ? "Restore" : "Remove"} a11y={`${removed ? "Restore" : "Remove"} ${id}`} onPress={onToggle} />
      </Row>
      {removed ? <T size="sm" muted>Removed from this plan.</T>
        : !info ? <T size="sm" muted>Checking the script…</T>
        : !info.ok ? <T>{`Cannot launch: ${info.error}`}</T>
        : (
          <>
            <T size="sm" muted mono>{`${info.path} · sha256 ${info.sha256}`}</T>
            <T size="sm" muted>This exact content is pinned at launch. If the file changes, the step fails instead of running the new version.</T>
            <Outgoing text={info.content} />
          </>
        )}
    </Card>
  );
}
