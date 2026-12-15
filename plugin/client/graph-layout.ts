// Top-down graph layout, pure so it can be tested: rows by dependency depth, each row centered horizontally.
import type { Flow } from "../shared/domain";

export const W_MIN = 132, W_MAX = 240, H = 60, GX = 20, FORK_GX = 56, GY = 36;
export type Pt = { x: number; y: number };
export type LaidEdge = { from: string; to: string; fork: boolean; a: Pt; b: Pt };

function groupRows(f: Flow) {
  const ids = f.plan.nodes.map((n) => n.id);
  const spec = (id: string) => f.nodes[id].spec;
  const besideSource = (id: string) => !spec(id).needs.length && !!spec(id).forkOf && !!f.nodes[spec(id).forkOf!];
  const parents = (id: string) => [...spec(id).needs, ...(spec(id).forkOf ? [spec(id).forkOf!] : [])].filter((p) => f.nodes[p]);
  const depth: Record<string, number> = {};
  const d = (id: string): number => (depth[id] ??= besideSource(id) ? d(spec(id).forkOf!) : parents(id).length ? 1 + Math.max(...parents(id).map(d)) : 0);
  ids.forEach(d);
  const rows: string[][] = [];
  const place = (id: string) => {
    (rows[depth[id]] ??= []).push(id);
    for (const c of ids) if (besideSource(c) && spec(c).forkOf === id) place(c);
  };
  ids.filter((id) => !besideSource(id)).forEach(place);
  const gapBefore = (r: string[], i: number) => (besideSource(r[i]) && spec(r[i]).forkOf === r[i - 1] ? FORK_GX : GX);
  return { ids, spec, besideSource, rows, gapBefore };
}

/** Largest node width in [W_MIN, W_MAX] that fits every row inside `panelWidth` without horizontal scroll. */
export function fitNodeWidth(f: Flow, panelWidth: number): number {
  if (!Number.isFinite(panelWidth) || panelWidth <= 0) return W_MAX;
  const { rows, gapBefore } = groupRows(f);
  let best = W_MAX;
  for (const r of rows) {
    if (!r?.length) continue;
    let gaps = 0;
    for (let i = 1; i < r.length; i++) gaps += gapBefore(r, i);
    best = Math.min(best, Math.floor((panelWidth - gaps) / r.length));
  }
  return Math.max(W_MIN, Math.min(W_MAX, best));
}

/**
 * Top-down layout: each dependency depth is a horizontal row centered across the graph width.
 * A fork with no dependencies sits right beside its source in the same row, joined by a short
 * dashed horizontal history edge so it never crosses need edges into a join.
 */
export function layout(f: Flow, w = W_MAX) {
  const { ids, spec, besideSource, rows, gapBefore } = groupRows(f);
  const rowOffsets = rows.map((r) => {
    const offs: number[] = [];
    let x = 0;
    for (let i = 0; i < (r?.length ?? 0); i++) {
      if (i > 0) x += w + gapBefore(r, i);
      offs.push(x);
    }
    return offs;
  });
  const rowWidths = rows.map((r, ri) => (r?.length ? rowOffsets[ri][r.length - 1] + w : 0));
  const width = Math.max(0, ...rowWidths);
  const pos: Record<string, Pt> = {};
  rows.forEach((r, ri) => {
    if (!r?.length) return;
    const startX = (width - rowWidths[ri]) / 2;
    const y = ri * (H + GY);
    r.forEach((id, ci) => {
      pos[id] = { x: startX + rowOffsets[ri][ci], y };
    });
  });
  const edges: LaidEdge[] = ids.flatMap((id) => [
    ...spec(id).needs.filter((p) => pos[p]).map((from) => ({
      from,
      to: id,
      fork: false,
      a: { x: pos[from].x + w / 2, y: pos[from].y + H },
      b: { x: pos[id].x + w / 2, y: pos[id].y },
    })),
    ...(spec(id).forkOf && pos[spec(id).forkOf!]
      ? [besideSource(id)
        ? {
            from: spec(id).forkOf!,
            to: id,
            fork: true,
            a: { x: pos[spec(id).forkOf!].x + w, y: pos[spec(id).forkOf!].y + H / 2 },
            b: { x: pos[id].x, y: pos[id].y + H / 2 },
          }
        : {
            from: spec(id).forkOf!,
            to: id,
            fork: true,
            a: { x: pos[spec(id).forkOf!].x + w / 2, y: pos[spec(id).forkOf!].y + H },
            b: { x: pos[id].x + w / 2, y: pos[id].y },
          }]
      : []),
  ]);
  const height = rows.length ? rows.length * (H + GY) - GY : 0;
  return { pos, edges, width, height };
}
