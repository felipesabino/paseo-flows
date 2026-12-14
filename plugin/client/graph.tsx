// Flow graph (wide) and dependency-ordered list (compact). Positioned Views; edges are rotated 2 px Views (proven in step 1).
import { useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import type { Flow, Node } from "../shared/domain";
import { usageShort } from "../shared/usage";
import { H, layout, type Pt, W } from "./graph-layout";
import { scriptOf, waitLine } from "./wait";
import { pinnedProfile, StatusLabel, STATUS_LABEL, T, useUi } from "./ui";
import { blinded } from "../shared/templates";

const providerOf = (f: Flow, n: Node) => {
  if (n.spec.kind !== "seat") return n.spec.kind === "gate" ? "You decide" : n.spec.kind === "join" ? "Join" : scriptOf(n) ? `Script ${scriptOf(n)!.script}` : "Adapter";
  if (blinded(f, n.spec.id)) return "Candidate · blind";
  const p = pinnedProfile(f, n.spec.profile);
  return p ? `${p.id} · ${p.provider}${p.model ? ` ${p.model}` : ""}` : n.spec.profile ?? "";
};
const reasonOf = (f: Flow, n: Node) =>
  n.reason ?? (n.spec.kind === "join" ? `${n.spec.needs.filter((d) => f.nodes[d]?.status === "done").length} of ${n.spec.needs.length} in` : n.status === "done" && n.outputRev ? `Output r${n.outputRev} · ${n.findings?.length ?? 0} findings` : "");

function StepCard({ f, id, selected, dim, onSelect, absolute }: { f: Flow; id: string; selected: boolean; dim: boolean; onSelect: (id: string) => void; absolute?: { x: number; y: number } }) {
  const { theme, snap } = useUi();
  const c = theme.colors;
  const [focus, setFocus] = useState(false);
  const n = f.nodes[id];
  const wl = waitLine(f, n, snap.now);
  return (
    <Pressable
      testID={`step-${id}`}
      accessibilityRole="button"
      accessibilityLabel={`${id} · ${n.spec.task}, ${STATUS_LABEL[n.status]}`}
      aria-selected={selected}
      onPress={() => onSelect(id)}
      onFocus={() => setFocus(true)}
      onBlur={() => setFocus(false)}
      style={{
        ...(absolute ? { position: "absolute" as const, left: absolute.x, top: absolute.y, width: W, height: H } : { marginBottom: 8 }),
        padding: 8, gap: 2, borderRadius: 8, opacity: dim ? 0.35 : 1,
        borderWidth: selected || focus ? 2 : 1, borderColor: selected || focus ? c.accent : c.border, backgroundColor: c.surface1,
      }}
    >
      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 6 }}>
        <StatusLabel status={n.status} />
        <T size="sm" muted lines={1} style={{ flexShrink: 1 }}>{providerOf(f, n)}</T>
      </View>
      <T bold lines={1}>{`${id} · ${n.spec.task}`}</T>
      <T size="sm" muted lines={absolute && (n.usage?.turns || wl) ? 1 : absolute ? 2 : 3}>{reasonOf(f, n) || " "}</T>
      {n.usage?.turns ? <T size="sm" muted lines={1}>{`Usage ${usageShort(n.usage)} tokens`}</T> : null}
      {wl ? <T size="sm" muted lines={1}>{wl}</T> : null}
    </Pressable>
  );
}

function Edge({ a, b, fork }: { a: Pt; b: Pt; fork: boolean }) {
  const { theme } = useUi();
  const c = theme.colors;
  const len = Math.hypot(b.x - a.x, b.y - a.y), ang = Math.atan2(b.y - a.y, b.x - a.x);
  const line = { position: "absolute" as const, left: (a.x + b.x) / 2 - len / 2, top: (a.y + b.y) / 2 - 1, width: len, height: 2, transform: [{ rotate: `${ang}rad` }] };
  if (!fork) return <View pointerEvents="none" style={{ ...line, backgroundColor: c.foregroundMuted, opacity: 0.6 }} />;
  // Dashes are separate Views: one-sided dashed borders are unreliable on native.
  return (
    <>
      <View pointerEvents="none" style={{ ...line, flexDirection: "row", gap: 5 }}>
        {Array.from({ length: Math.max(1, Math.floor(len / 11)) }, (_, i) => <View key={i} style={{ width: 6, height: 2, backgroundColor: c.foregroundMuted }} />)}
      </View>
      <View pointerEvents="none" style={{ position: "absolute", left: a.x === b.x ? a.x + 6 : (a.x + b.x) / 2 - 24, top: (a.y + b.y) / 2 - (a.x === b.x ? 9 : 18), backgroundColor: c.surface0, paddingHorizontal: 3 }}>
        <T size="sm" muted>history</T>
      </View>
    </>
  );
}

export function FlowGraph({ f, selected, onSelect, needsOnly }: { f: Flow; selected?: string; onSelect: (id: string) => void; needsOnly: boolean }) {
  const { pos, edges, width, height } = useMemo(() => layout(f), [f]);
  return (
    <ScrollView horizontal style={{ flex: 1 }}>
      <ScrollView>
        <View style={{ width, height: height + 8, margin: 8 }} accessibilityLabel="Flow graph. Dashed edges are fork history and never block a step.">
          {edges.map(({ from, to, fork, a, b }) => <Edge key={`${from}>${to}`} fork={fork} a={a} b={b} />)}
          {f.plan.nodes.map(({ id }) => <StepCard key={id} f={f} id={id} selected={selected === id} dim={needsOnly && f.nodes[id].status !== "needs_input"} onSelect={onSelect} absolute={pos[id]} />)}
        </View>
      </ScrollView>
    </ScrollView>
  );
}

export function StepList({ f, selected, onSelect, needsOnly }: { f: Flow; selected?: string; onSelect: (id: string) => void; needsOnly: boolean }) {
  const ids = f.order.filter((id) => !needsOnly || f.nodes[id].status === "needs_input");
  return (
    <View>
      <T size="sm" muted style={{ marginBottom: 6 }}>Steps in dependency order</T>
      {ids.map((id) => {
        const n = f.nodes[id];
        return (
          <View key={id}>
            {n.spec.forkOf ? <T size="sm" muted>{`Forked from ${n.spec.forkOf} (history only)`}</T> : null}
            {n.spec.needs.length ? <T size="sm" muted>{`After ${n.spec.needs.join(", ")}`}</T> : null}
            <StepCard f={f} id={id} selected={selected === id} dim={false} onSelect={onSelect} />
          </View>
        );
      })}
      {!ids.length ? <T muted>Nothing needs you in this flow.</T> : null}
    </View>
  );
}
