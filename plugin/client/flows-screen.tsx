// The Flows screen: top bar, flow view (graph or list + inspector or merge), inbox, profiles, plan preview.
import { type PluginScreenProps, useAgent, useAgents, useRpc, useSubscription } from "@getpaseo/plugin/client";
import { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";
import type { Flow, Origin } from "../shared/domain";
import { usageLong } from "../shared/usage";
import { RequestPlanRpc, type Snapshot, WatchSub } from "../shared/rpc";
import { FlowGraph, StepList } from "./graph";
import { Inbox, inboxCount as countInbox } from "./inbox";
import { Inspector } from "./inspector";
import { mergeBasis, readyToMerge } from "../shared/delivery";
import { findNextFlowPlan } from "../shared/report";
import { MergePanel, usePreview } from "./merge";
import { NextFlowCard } from "./next-flow";
import { PlanPreview } from "./plan";
import { ArenaPanel, InterrogatePanel } from "./arena";
import { Profiles } from "./profiles";
import { SeatBranches } from "./branches";
import { Btn, Card, ErrorText, Row, slotsUsed, T, UiContext, useAct, useUi } from "./ui";

type Tab = "flow" | "inbox" | "profiles";

export function FlowsScreen({ theme, layout, params, navigation, host }: PluginScreenProps) {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const sub = useSubscription(WatchSub, {}, setSnap);
  const [tab, setTab] = useState<Tab>("flow");
  const [sel, setSel] = useState<string | undefined>(params.flowId ? `flow:${params.flowId}` : params.draftId ? `draft:${params.draftId}` : undefined);
  const [node, setNode] = useState<string>();
  const [mergeFor, setMergeFor] = useState<{ flowId: string; mergeId: string }>();
  useEffect(() => {
    if (params.flowId) { setSel(`flow:${params.flowId}`); setTab("flow"); }
    else if (params.draftId) { setSel(`draft:${params.draftId}`); setTab("flow"); }
  }, [params.flowId, params.draftId]);
  const c = theme.colors;
  // Pin the default selection, so cancelling or finishing the shown flow does not jump to another one.
  const fallback = snap ? defaultSelection(snap) : undefined;
  useEffect(() => { if (!sel && fallback) setSel(fallback); }, [sel, fallback]);
  if (!snap) return <View style={{ flex: 1, padding: 24, backgroundColor: c.surface0 }}><UiContext.Provider value={{ theme, compact: layout.compact, snap: { now: 0, flows: {}, drafts: [], profiles: [], dry: false } }}><T muted>{sub.status === "error" ? `Flows is not reachable: ${sub.error.message}` : "Loading flows…"}</T></UiContext.Provider></View>;

  const { live, finished, drafts } = groups(snap);
  const current = sel ?? fallback;
  const flow = current?.startsWith("flow:") ? snap.flows[current.slice(5)] : undefined;
  const draft = current?.startsWith("draft:") ? snap.drafts.find((d) => d.id === current.slice(6)) : undefined;
  const pick = (s: string) => { setSel(s); setNode(undefined); setTab("flow"); };
  const inboxCount = countInbox(snap.flows);

  return (
    <UiContext.Provider value={{ theme, compact: layout.compact, snap }}>
      <View style={{ flex: 1, backgroundColor: c.surface0 }}>
        <ScrollView contentContainerStyle={{ padding: layout.compact ? 12 : 20, gap: 12 }}>
          {snap.dry ? (
            <View accessibilityRole="alert" testID="dry-banner" style={{ borderWidth: 1, borderColor: c.statusWarning, borderRadius: 8, padding: 8, backgroundColor: c.surface1 }}>
              <T bold tone={c.statusWarning}>Dry run: no agent is created.</T>
              <T size="sm" muted>Launches, messages and merges are simulated. Use Simulate turn on a running seat to play its report.</T>
            </View>
          ) : null}
          <Row>
            <Btn role="tab" label="Flow" selected={tab === "flow"} onPress={() => setTab("flow")} testID="tab-flow" />
            <Btn role="tab" label={`Inbox (${inboxCount})`} a11y={`Inbox, ${inboxCount} open`} selected={tab === "inbox"} onPress={() => setTab("inbox")} testID="tab-inbox" />
            <Btn role="tab" label="Profiles" selected={tab === "profiles"} onPress={() => setTab("profiles")} testID="tab-profiles" />
            {snap.dry ? <DemoFlow hostId={host.id} onDraft={(id) => pick(`draft:${id}`)} /> : null}
          </Row>
          {tab === "flow" ? (
            <>
              <Picker live={live} finished={finished} drafts={drafts} current={current} onPick={pick} />
              {flow ? <FlowBar f={flow} /> : null}
              {draft ? <PlanPreview key={draft.id} draft={draft} onLaunched={(id) => pick(`flow:${id}`)} onDeleted={() => setSel(undefined)} /> : null}
              {flow ? (
                <FlowView key={flow.id} f={flow} node={node} setNode={setNode} navigation={navigation} onGoInbox={() => setTab("inbox")}
                  onStartedFlow={(id) => pick(`flow:${id}`)}
                  mergeId={mergeFor?.flowId === flow.id ? mergeFor.mergeId : undefined} setMergeId={(id) => setMergeFor(id ? { flowId: flow.id, mergeId: id } : undefined)} />
              ) : null}
              {!flow && !draft ? <T muted>No flow yet. Run /flow in a chat to plan one{snap.dry ? ", or press New demo flow" : ""}.</T> : null}
            </>
          ) : null}
          {tab === "inbox" ? <Inbox onOpenFlow={(id, n) => { pick(`flow:${id}`); setNode(n); }} onReviewMerge={(id) => { pick(`flow:${id}`); setMergeFor({ flowId: id, mergeId: "" }); }} /> : null}
          {tab === "profiles" ? <Profiles /> : null}
        </ScrollView>
      </View>
    </UiContext.Provider>
  );
}

/** Flows newest first (by their draft's time), split into live and finished; drafts not yet launched. */
function groups(snap: Snapshot) {
  const flows = Object.values(snap.flows);
  const created = (f: Flow) => snap.drafts.find((d) => `flow-${d.id.slice(6)}` === f.id)?.created ?? 0;
  return {
    live: flows.filter((f) => f.state === "running" || f.state === "paused" || readyToMerge(f)).sort((a, b) => created(b) - created(a)),
    finished: flows.filter((f) => (f.state === "done" && !readyToMerge(f)) || f.state === "cancelled").sort((a, b) => created(b) - created(a)),
    drafts: snap.drafts.filter((d) => d.status !== "launched"),
  };
}
function defaultSelection(snap: Snapshot) {
  const { live, drafts } = groups(snap);
  return live[0] ? `flow:${live[0].id}` : drafts[0] ? `draft:${drafts[0].id}` : undefined;
}

function Picker({ live, finished, drafts, current, onPick }: { live: Flow[]; finished: Flow[]; drafts: Snapshot["drafts"]; current?: string; onPick: (s: string) => void }) {
  const [showDone, setShowDone] = useState(false);
  const label = (f: Flow) => `${f.id} · ${f.plan.goal.slice(0, 32)} · ${stateLabel(f)}`;
  return (
    <View style={{ gap: 6 }}>
      <T size="sm" muted>Flows and drafts</T>
      <Row>
        {live.map((f) => <Btn key={f.id} small role="radio" label={label(f)} selected={current === `flow:${f.id}`} onPress={() => onPick(`flow:${f.id}`)} testID={`pick-${f.id}`} />)}
        {drafts.map((d) => <Btn key={d.id} small role="radio" label={`${d.id} · draft · ${d.status}`} selected={current === `draft:${d.id}`} onPress={() => onPick(`draft:${d.id}`)} testID={`pick-${d.id}`} />)}
        {finished.length ? <Btn small label={showDone ? "Hide finished" : `Finished (${finished.length})`} onPress={() => setShowDone(!showDone)} /> : null}
        {showDone ? finished.map((f) => <Btn key={f.id} small role="radio" label={label(f)} selected={current === `flow:${f.id}`} onPress={() => onPick(`flow:${f.id}`)} />) : null}
      </Row>
    </View>
  );
}

const stateLabel = (f: Flow) => (readyToMerge(f) ? "Ready to merge" : f.state);

function FlowBar({ f }: { f: Flow }) {
  const { theme } = useUi();
  const { run, err, busy } = useAct();
  const [confirm, setConfirm] = useState(false);
  const stateTone = f.state === "running" || readyToMerge(f) ? theme.colors.accent : f.state === "done" ? theme.colors.statusSuccess : f.state === "cancelled" ? theme.colors.statusDanger : theme.colors.statusWarning;
  return (
    <Card>
      <Row style={{ justifyContent: "space-between" }}>
        <View style={{ flexShrink: 1, gap: 2 }}>
          <T bold>{f.plan.goal}</T>
          <T size="sm" muted>{`${f.id} · plan r${f.planRev} · origin ${f.origin.agentId} · done when: ${f.plan.done}`}</T>
          <T size="sm" muted>{`Flow usage: ${usageLong(f.usage)}`}</T>
        </View>
        <Row>
          <T bold tone={stateTone}>{readyToMerge(f) ? "Ready to merge" : `Flow ${f.state}`}</T>
          <View testID="models"><T>{`Models ${slotsUsed(f)}/${f.plan.maxActive}`}</T></View>
          {f.state === "running" ? <Btn small label="Pause" disabled={busy} onPress={() => run({ type: "flow.paused", flowId: f.id })} /> : null}
          {f.state === "paused" ? <Btn small label="Resume" disabled={busy} onPress={() => run({ type: "flow.resumed", flowId: f.id })} /> : null}
          {f.state === "running" || f.state === "paused" ? <Btn small label="Cancel flow" onPress={() => setConfirm(true)} /> : null}
          {readyToMerge(f) ? <Btn small label="Close without merging" onPress={() => setConfirm(true)} /> : null}
        </Row>
      </Row>
      {confirm ? (
        <View accessibilityRole="alert" style={{ gap: 6 }}>
          <T bold>{readyToMerge(f) ? "Close this flow without merging?" : "Cancel this flow?"}</T>
          <T>{readyToMerge(f) ? "Findings not yet merged are never sent to the origin chat. The flow moves to Finished." : "Open questions close and no new turn starts. Remote work needs its own cancellation."}</T>
          <Row>
            <Btn small primary label={readyToMerge(f) ? "Yes, close it" : "Yes, cancel the flow"} disabled={busy} onPress={async () => { await run({ type: "flow.cancelled", flowId: f.id }); setConfirm(false); }} />
            <Btn small label="Keep it" onPress={() => setConfirm(false)} />
          </Row>
        </View>
      ) : null}
      <SeatBranches f={f} />
      <ErrorText text={err} />
    </Card>
  );
}

function FlowView({ f, node, setNode, navigation, onGoInbox, onStartedFlow, mergeId, setMergeId }: { f: Flow; node?: string; setNode: (id?: string) => void; navigation: PluginScreenProps["navigation"]; onGoInbox: () => void; onStartedFlow: (flowId: string) => void; mergeId?: string; setMergeId: (id?: string) => void }) {
  const { compact } = useUi();
  const [view, setView] = useState<"graph" | "list">("graph");
  const [needsOnly, setNeedsOnly] = useState(false);
  const [stepPanel, setStepPanel] = useState(false);
  const preview = usePreview(f, (id) => { setMergeId(id); setStepPanel(false); });
  const ready = Object.keys(mergeBasis(f));
  const needs = Object.values(f.nodes).filter((n) => n.status === "needs_input").length;
  const handoff = findNextFlowPlan(f);
  // The inbox asks for a merge with an empty id: start the server preview once.
  useEffect(() => { if (mergeId === "") void preview.start(); }, [mergeId]);
  const list = compact || view === "list";
  const [paneW, setPaneW] = useState(Infinity);
  const stacked = compact || paneW < 760;
  const m = mergeId ? f.merges[mergeId] : undefined;
  const showMerge = mergeId !== undefined && (!node || stepPanel === false);
  const select = (id?: string) => { setNode(id); setStepPanel(true); };
  const panel = showMerge && mergeId ? <MergePanel f={f} mergeId={mergeId} onPreviewed={(id) => { setMergeId(id); setStepPanel(false); }} onClose={() => setMergeId(undefined)} />
    : node ? <Inspector key={node} f={f} id={node} navigation={navigation} onGoInbox={onGoInbox} onStartedFlow={onStartedFlow} />
    : <T muted>Select a step to see its status, attempts and findings.</T>;
  return (
    <View style={{ gap: 12 }}>
      <Row>
        {!compact ? <><Btn small role="tab" label="Graph" selected={view === "graph"} onPress={() => setView("graph")} /><Btn small role="tab" label="List" selected={view === "list"} onPress={() => setView("list")} /></> : null}
        <Btn small label={`Needs you (${needs})`} selected={needsOnly} onPress={() => setNeedsOnly(!needsOnly)} testID="needs-filter" />
        {m && !showMerge ? <Btn small primary label={m.status === "stale" ? "Back to merge preview (stale)" : "Back to merge preview"} onPress={() => setStepPanel(false)} testID="back-to-merge" /> : null}
        {!showMerge ? <Btn small primary={ready.length > 0} disabled={!ready.length || preview.busy} label={`Review merge (${ready.length})`} a11y={`Review merge, ${ready.length} branches ready`} onPress={() => preview.start()} testID="review-merge" /> : null}
        {!ready.length && !showMerge ? <T size="sm" muted>No new findings to merge yet.</T> : null}
      </Row>
      <ErrorText text={preview.err} />
      {handoff && (showMerge || node !== handoff.nodeId) ? <NextFlowCard f={f} nodeId={handoff.nodeId} plan={handoff.plan} onStartedFlow={onStartedFlow} testID="next-flow-handoff" buttonTestID="start-next-flow" /> : null}
      {f.plan.template?.startsWith("arena@") ? <ArenaPanel f={f} onGoInbox={onGoInbox} /> : f.plan.template?.startsWith("interrogate@") ? <InterrogatePanel f={f} /> : null}
      {/* Stack below 760 px too: beside the 400 px Inspector the graph column would shrink to nothing. */}
      <View onLayout={(e) => setPaneW(e.nativeEvent.layout.width)} style={{ flexDirection: stacked ? "column" : "row", gap: 12, alignItems: "flex-start" }}>
        <View style={{ flex: stacked ? undefined : 1, minWidth: 0, width: stacked ? "100%" : undefined, minHeight: list || stacked ? undefined : 360 }}>
          {list ? <StepList f={f} selected={node} onSelect={select} needsOnly={needsOnly} /> : <FlowGraph f={f} selected={node} onSelect={select} needsOnly={needsOnly} />}
        </View>
        <View style={{ width: stacked ? "100%" : 400, gap: 12 }} accessibilityLabel={showMerge ? "Merge preview" : "Inspector"}>{panel}</View>
      </View>
    </View>
  );
}

/** Dry run only: a demo draft. The origin is any agent of this host; in dry run the server never messages it. */
function DemoFlow({ hostId, onDraft }: { hostId: string; onDraft: (draftId: string) => void }) {
  const refs = useAgents();
  const first = refs.find((r): r is Extract<typeof r, { hostId: string }> => "hostId" in r);
  return first ? <DemoFromAgent agentRef={first} onDraft={onDraft} /> : <DemoButton origin={{ hostId, workspaceId: "dry-demo", agentId: "dry-demo" }} onDraft={onDraft} />;
}
function DemoFromAgent({ agentRef, onDraft }: { agentRef: { hostId: string; id: string }; onDraft: (draftId: string) => void }) {
  const ws = useAgent(agentRef.id, (a) => a.workspaceId);
  return <DemoButton origin={{ hostId: agentRef.hostId, workspaceId: ws ?? "dry-demo", agentId: agentRef.id }} onDraft={onDraft} />;
}
function DemoButton({ origin, onDraft }: { origin: Origin; onDraft: (draftId: string) => void }) {
  const req = useRpc(RequestPlanRpc);
  const [err, setErr] = useState<string>();
  return (
    <>
      <Btn label="New demo flow" testID="new-demo" onPress={async () => {
        setErr(undefined);
        try { onDraft((await req({ origin, goal: "Find buyers of French data" })).draftId); } catch (e) { setErr(String(e)); }
      }} />
      <Btn label="New pipeline demo" testID="new-pipeline-demo" onPress={async () => {
        setErr(undefined);
        try { onDraft((await req({ origin, goal: "Release ingest v2.4 to eu-west", template: "pipeline" })).draftId); } catch (e) { setErr(String(e)); }
      }} />
      <ErrorText text={err} />
    </>
  );
}
