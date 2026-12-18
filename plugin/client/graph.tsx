// Flow graph (top-down, compact cards, right-angle View edges) and dependency-ordered list (compact).
import { useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import type { Flow, Node } from "../shared/domain";
import { usageShort } from "../shared/usage";
import { fitNodeWidth, GY, H, layout, type Pt, W_MAX } from "./graph-layout";
import { scriptOf, waitLine } from "./wait";
import { pinnedProfile, StatusLabel, STATUS_LABEL, statusTone, T, useUi } from "./ui";
import { blinded } from "../shared/templates";
import { execBadge, useExecution } from "./execution";
import { hasRejectFinding } from "../shared/rework";

const STROKE = 2;
const ARROW = 5;
const ARROW_HALF = 4;
const CANVAS_MARGIN = 8;

const providerOf = (f: Flow, n: Node) => {
  if (n.spec.kind !== "seat") return n.spec.kind === "gate" ? "You decide" : n.spec.kind === "join" ? "Join" : scriptOf(n) ? `Script ${scriptOf(n)!.script}` : "Adapter";
  if (blinded(f, n.spec.id)) return "Candidate · blind";
  const p = pinnedProfile(f, n.spec.profile);
  return p ? `${p.id} · ${p.provider}${p.model ? ` ${p.model}` : ""}` : n.spec.profile ?? "";
};
const reasonOf = (f: Flow, n: Node) =>
  n.reason ?? (n.spec.kind === "join"
    ? `${n.spec.needs.filter((d) => f.nodes[d]?.status === "done").length} of ${n.spec.needs.length} in`
    : n.status === "done" && hasRejectFinding(n)
      ? `Rejected · ${n.findings?.length ?? 0} findings`
      : n.status === "done" && n.outputRev
        ? `Output r${n.outputRev} · ${n.findings?.length ?? 0} findings`
        : "");

function StepCard({ f, id, selected, dim, onSelect, absolute, width = W_MAX }: { f: Flow; id: string; selected: boolean; dim: boolean; onSelect: (id: string) => void; absolute?: Pt; width?: number }) {
  const { theme, snap } = useUi();
  const c = theme.colors;
  const [focus, setFocus] = useState(false);
  const n = f.nodes[id];
  const wl = waitLine(f, n, snap.now);
  const agents = execBadge(useExecution(f), id);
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
        ...(absolute
          ? { position: "absolute" as const, left: absolute.x, top: absolute.y, width, height: H, paddingHorizontal: 8, paddingVertical: 5, gap: 1, justifyContent: "center" as const, overflow: "hidden" as const }
          : { marginBottom: 8, padding: 8, gap: 2 }),
        borderRadius: 8, opacity: dim ? 0.35 : 1,
        borderWidth: selected || focus ? 2 : 1, borderColor: selected || focus ? c.accent : c.border, backgroundColor: c.surface1,
      }}
    >
      {absolute ? (
        <>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, flexShrink: 0, backgroundColor: hasRejectFinding(n) ? c.statusDanger : statusTone(c, n.status) }} />
            <T size="sm" bold lines={1} style={{ flex: 1, lineHeight: 16 }}>{`${id} · ${n.spec.task}`}</T>
          </View>
          <T size="sm" muted lines={1} style={{ lineHeight: 14 }}>{providerOf(f, n) || " "}</T>
          {/* The status word stays in text here: the dot alone would carry it by color only. */}
          <T size="sm" muted lines={1} style={{ fontSize: 11, lineHeight: 13 }}>{[STATUS_LABEL[n.status], agents, wl || reasonOf(f, n)].filter(Boolean).join(" · ")}</T>
        </>
      ) : (
        <>
          <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 6 }}>
            <StatusLabel status={n.status} />
            <T size="sm" muted lines={1} style={{ flexShrink: 1 }}>{providerOf(f, n)}</T>
          </View>
          <T bold lines={1}>{`${id} · ${n.spec.task}`}</T>
          <T size="sm" muted lines={3}>{reasonOf(f, n) || " "}</T>
          {n.usage?.turns ? <T size="sm" muted lines={1}>{`Usage ${usageShort(n.usage)} tokens`}</T> : null}
          {wl ? <T size="sm" muted lines={1}>{wl}</T> : null}
          {agents ? <T size="sm" muted lines={1}>{`Started ${agents}`}</T> : null}
        </>
      )}
    </Pressable>
  );
}

/** Axis-aligned dashed segment built from plain Views (one-sided dashed borders are unreliable on native). */
function DashSegment({ x, y, len, vertical, color }: { x: number; y: number; len: number; vertical: boolean; color: string }) {
  if (len <= 0) return null;
  const count = Math.max(1, Math.floor(len / 9));
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        left: vertical ? x - STROKE / 2 : x,
        top: vertical ? y : y - STROKE / 2,
        width: vertical ? STROKE : len,
        height: vertical ? len : STROKE,
        flexDirection: vertical ? "column" : "row",
        gap: 4,
        overflow: "hidden",
      }}
    >
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={{ width: vertical ? STROKE : 5, height: vertical ? 5 : STROKE, backgroundColor: color }} />
      ))}
    </View>
  );
}

function ArrowHead({ x, y, dir, color }: { x: number; y: number; dir: "down" | "right"; color: string }) {
  if (dir === "right") {
    return (
      <View
        pointerEvents="none"
        style={{
          position: "absolute", left: x - ARROW, top: y - ARROW_HALF, width: 0, height: 0,
          borderTopWidth: ARROW_HALF, borderBottomWidth: ARROW_HALF, borderLeftWidth: ARROW,
          borderTopColor: "transparent", borderBottomColor: "transparent", borderLeftColor: color,
        }}
      />
    );
  }
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute", left: x - ARROW_HALF, top: y - ARROW, width: 0, height: 0,
        borderLeftWidth: ARROW_HALF, borderRightWidth: ARROW_HALF, borderTopWidth: ARROW,
        borderLeftColor: "transparent", borderRightColor: "transparent", borderTopColor: color,
      }}
    />
  );
}

function Edge({ a, b, fork }: { a: Pt; b: Pt; fork: boolean }) {
  const { theme } = useUi();
  const c = theme.colors;
  const color = c.foregroundMuted;
  const straight = Math.abs(a.x - b.x) < 0.5;

  // Horizontal dashed fork edge (fork placed right beside its source in the same row).
  if (fork && a.y === b.y) {
    const len = Math.max(4, b.x - a.x - ARROW);
    return (
      <>
        <DashSegment x={a.x} y={a.y} len={len} vertical={false} color={color} />
        <ArrowHead x={b.x} y={b.y} dir="right" color={color} />
        <View pointerEvents="none" style={{ position: "absolute", left: (a.x + b.x) / 2 - 20, top: a.y - 16, backgroundColor: c.surface0, paddingHorizontal: 3 }}>
          <T size="sm" muted style={{ fontSize: 10, lineHeight: 12 }}>history</T>
        </View>
      </>
    );
  }

  const midY = b.y - Math.round(GY / 2);
  if (!fork) {
    return (
      <>
        {straight ? (
          <View pointerEvents="none" style={{ position: "absolute", left: a.x - STROKE / 2, top: a.y, width: STROKE, height: Math.max(0, b.y - a.y - ARROW), backgroundColor: color }} />
        ) : (
          <>
            <View pointerEvents="none" style={{ position: "absolute", left: a.x - STROKE / 2, top: a.y, width: STROKE, height: Math.max(0, midY - a.y + STROKE / 2), backgroundColor: color }} />
            <View pointerEvents="none" style={{ position: "absolute", left: Math.min(a.x, b.x) - STROKE / 2, top: midY - STROKE / 2, width: Math.abs(b.x - a.x) + STROKE, height: STROKE, backgroundColor: color }} />
            <View pointerEvents="none" style={{ position: "absolute", left: b.x - STROKE / 2, top: midY - STROKE / 2, width: STROKE, height: Math.max(0, b.y - midY - ARROW + STROKE / 2), backgroundColor: color }} />
          </>
        )}
        <ArrowHead x={b.x} y={b.y} dir="down" color={color} />
      </>
    );
  }

  // Vertical/right-angle dashed fork edge (when the fork also declares needs).
  return (
    <>
      {straight ? (
        <DashSegment x={a.x} y={a.y} len={Math.max(0, b.y - a.y - ARROW)} vertical={true} color={color} />
      ) : (
        <>
          <DashSegment x={a.x} y={a.y} len={Math.max(0, midY - a.y)} vertical={true} color={color} />
          <DashSegment x={Math.min(a.x, b.x)} y={midY} len={Math.abs(b.x - a.x)} vertical={false} color={color} />
          <DashSegment x={b.x} y={midY} len={Math.max(0, b.y - midY - ARROW)} vertical={true} color={color} />
        </>
      )}
      <ArrowHead x={b.x} y={b.y} dir="down" color={color} />
      <View pointerEvents="none" style={{ position: "absolute", left: (a.x + b.x) / 2 - 20, top: midY - 14, backgroundColor: c.surface0, paddingHorizontal: 3 }}>
        <T size="sm" muted style={{ fontSize: 10, lineHeight: 12 }}>history</T>
      </View>
    </>
  );
}

export function FlowGraph({ f, selected, onSelect, needsOnly }: { f: Flow; selected?: string; onSelect: (id: string) => void; needsOnly: boolean }) {
  const [panelW, setPanelW] = useState(0);
  const avail = Math.max(0, panelW - CANVAS_MARGIN * 2);
  const nodeW = useMemo(() => fitNodeWidth(f, avail), [f, avail]);
  const { pos, edges, width, height } = useMemo(() => layout(f, nodeW), [f, nodeW]);
  const needsHScroll = panelW > 0 && width + CANVAS_MARGIN * 2 > panelW;

  const canvas = (
    <View
      style={{ width, height: height + CANVAS_MARGIN, margin: CANVAS_MARGIN, alignSelf: needsHScroll ? "flex-start" : "center" }}
      accessibilityLabel="Flow graph. Dashed edges are fork history and never block a step."
    >
      <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, width, height, opacity: 0.65 }}>
        {edges.map(({ from, to, fork, a, b }) => <Edge key={`${from}>${to}`} fork={fork} a={a} b={b} />)}
      </View>
      {f.plan.nodes.map(({ id }) => (
        <StepCard key={id} f={f} id={id} selected={selected === id} dim={needsOnly && f.nodes[id].status !== "needs_input"} onSelect={onSelect} absolute={pos[id]} width={nodeW} />
      ))}
    </View>
  );

  return (
    <View
      style={{ flex: 1, width: "100%", overflow: "hidden" }}
      onLayout={(e) => {
        const w = Math.round(e.nativeEvent.layout.width);
        if (w > 0 && w !== panelW) setPanelW(w);
      }}
    >
      {needsHScroll ? <ScrollView horizontal style={{ width: "100%" }}>{canvas}</ScrollView> : canvas}
    </View>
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
