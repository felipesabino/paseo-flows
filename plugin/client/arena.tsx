// Arena comparison and Interrogate views: the template's seats side by side. Reads the flow only; acts through the Inbox.
import { View } from "react-native";
import type { Finding, Flow, Node } from "../shared/domain";
import { blinded, isCandidateGate } from "../shared/templates";
import { Btn, Card, pinnedProfile, Row, StatusLabel, T, useUi } from "./ui";

function Findings({ list }: { list?: Finding[] }) {
  if (!list?.length) return <T size="sm" muted>No findings.</T>;
  return <>{list.map((x) => (
    <View key={x.id} style={{ gap: 2 }}>
      <T size="sm">{`${x.id} · ${x.claim}`}</T>
      {x.repro ? <T size="sm" muted mono>{`$ ${x.repro} → ${x.actual ?? "?"} (expected ${x.expected ?? "?"})`}</T> : null}
    </View>
  ))}</>;
}

/** Felipe, 2026-12-15: a blind candidate may ask; the answer goes to its session only. */
export const ONLY_THIS_CANDIDATE = "Only this candidate gets this answer.";

function Column({ f, n, title, testID }: { f: Flow; n: Node; title: string; testID: string }) {
  const { compact } = useUi();
  const asks = blinded(f, n.spec.id) && Object.values(f.actions).some((a) => a.nodeId === n.spec.id && a.status === "open" && !a.permission);
  return (
    <Card testID={testID} style={{ flex: compact ? undefined : 1, minWidth: 200 }}>
      <Row style={{ justifyContent: "space-between" }}><T bold>{title}</T><StatusLabel status={n.status} /></Row>
      {asks ? <T size="sm">{`Asks you a question in the Inbox. ${ONLY_THIS_CANDIDATE}`}</T> : null}
      {n.summary ? <T>{n.summary}</T> : <T size="sm" muted>{n.reason ?? "No report yet."}</T>}
      <Findings list={n.findings} />
    </Card>
  );
}

const who = (f: Flow, id: string) => { const p = pinnedProfile(f, f.nodes[id].spec.profile); return p ? `${p.id} · ${p.provider}${p.model ? ` ${p.model}` : ""}` : "?"; };

export function ArenaPanel({ f, onGoInbox }: { f: Flow; onGoInbox: () => void }) {
  const { compact } = useUi();
  const gate = Object.values(f.nodes).find((n) => isCandidateGate(f.nodes, n.spec))!;
  const cands = gate.spec.select!;
  const judge = Object.values(f.nodes).find((n) => n.spec.role?.startsWith("judge@"));
  const verify = Object.values(f.nodes).find((n) => n.spec.role?.startsWith("verifier@"));
  const blind = blinded(f, cands[0]);
  return (
    <Card testID="arena-panel">
      <T bold>{`Arena · ${f.plan.template} · roles ${(f.plan.roles ?? []).map((r) => `${r.id}@v${r.v}`).join(", ")}`}</T>
      <T size="sm" muted>{blind ? "Same brief, same budget, separate copies. Candidates show blind labels until you pick; the judge sees only the labels too." : "Labels revealed after your pick."}</T>
      <View style={{ flexDirection: compact ? "column" : "row", gap: 8 }}>
        {cands.map((id) => <Column key={id} f={f} n={f.nodes[id]} testID={`arena-cand-${id}`} title={blind ? `Candidate ${id}` : `Candidate ${id} = ${who(f, id)}${gate.selected === id ? " · picked" : ""}`} />)}
      </View>
      {judge ? <Column f={f} n={judge} title="Judge (blind)" testID="arena-judge" /> : null}
      <Card testID="arena-selection">
        <Row style={{ justifyContent: "space-between" }}><T bold>Selection · you decide</T><StatusLabel status={gate.status} /></Row>
        <T>{gate.status === "done" ? `You picked ${gate.selected}. Nothing merges on its own.` : gate.status === "failed" ? gate.reason ?? "No winner." : gate.status === "needs_input" ? "Pick the winner in the Inbox. No candidate is picked or merged automatically." : "Opens after the judge reports."}</T>
        {gate.status === "needs_input" ? <Btn small primary label="Pick in Inbox" onPress={onGoInbox} /> : null}
      </Card>
      {verify ? <Column f={f} n={verify} title={`Verification · separate seat${gate.selected ? ` · checks ${gate.selected}` : ""}`} testID="arena-verify" /> : null}
    </Card>
  );
}

const VERDICTS = [["confirmed", "Confirmed"], ["unconfirmed", "Unconfirmed (could not run)"], ["dismissed", "Dismissed"], ["none", "No verdict given (not confirmed)"]] as const;

export function InterrogatePanel({ f }: { f: Flow }) {
  const { compact } = useUi();
  const reviewers = Object.values(f.nodes).filter((n) => n.spec.role?.startsWith("reviewer@"));
  const repro = Object.values(f.nodes).find((n) => n.spec.role?.startsWith("reproducer@"));
  return (
    <Card testID="interrogate-panel">
      <T bold>{`Interrogate · ${f.plan.template} · roles ${(f.plan.roles ?? []).map((r) => `${r.id}@v${r.v}`).join(", ")}`}</T>
      <T size="sm" muted>Each reviewer tries to break the work under its own hypothesis, in a disposable copy. Only a rerun on a clean copy confirms a finding. Fixes need a new task.</T>
      <View style={{ flexDirection: compact ? "column" : "row", gap: 8 }}>
        {reviewers.map((n) => <Column key={n.spec.id} f={f} n={n} testID={`interrogate-${n.spec.id}`} title={`${n.spec.id} · ${n.spec.task.split("Hypothesis: ")[1] ?? n.spec.task}`} />)}
      </View>
      {repro ? (
        <Card testID="interrogate-verdict">
          <Row style={{ justifyContent: "space-between" }}><T bold>Consolidated answer · reproduced on a clean copy</T><StatusLabel status={repro.status} /></Row>
          {repro.status !== "done" ? <T size="sm" muted>{repro.reason ?? "Runs after the reviewers report."}</T> : VERDICTS.map(([v, label]) => {
            const list = (repro.findings ?? []).filter((x) => (x.verdict ?? "none") === v);
            if (v === "none" && !list.length) return null;
            return <View key={v} style={{ gap: 2 }}><T bold>{`${label} (${list.length})`}</T><Findings list={list} /></View>;
          })}
        </Card>
      ) : null}
    </Card>
  );
}
