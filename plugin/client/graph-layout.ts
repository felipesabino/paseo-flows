// Graph layout, pure so it can be tested: columns by dependency depth, rows centered per column.
import type { Flow } from "../shared/domain";

export const W = 220, H = 92, GX = 70, GY = 22;
export type Pt = { x: number; y: number };
export type LaidEdge = { from: string; to: string; fork: boolean; a: Pt; b: Pt };

/**
 * A fork with no dependencies sits in its source's column, right below it, with a short vertical history edge:
 * a fork in the next column would cross the edges into a join. Scheduling ignores fork edges either way.
 */
export function layout(f: Flow) {
  const ids = f.plan.nodes.map((n) => n.id);
  const spec = (id: string) => f.nodes[id].spec;
  const besideSource = (id: string) => !spec(id).needs.length && !!spec(id).forkOf && !!f.nodes[spec(id).forkOf!];
  const parents = (id: string) => [...spec(id).needs, ...(spec(id).forkOf ? [spec(id).forkOf!] : [])].filter((p) => f.nodes[p]);
  const depth: Record<string, number> = {};
  const d = (id: string): number => (depth[id] ??= besideSource(id) ? d(spec(id).forkOf!) : parents(id).length ? 1 + Math.max(...parents(id).map(d)) : 0);
  ids.forEach(d);
  const cols: string[][] = [];
  const place = (id: string) => {
    (cols[depth[id]] ??= []).push(id);
    for (const c of ids) if (besideSource(c) && spec(c).forkOf === id) place(c);
  };
  ids.filter((id) => !besideSource(id)).forEach(place);
  const tallest = Math.max(...cols.map((c) => c?.length ?? 0));
  const pos: Record<string, Pt> = {};
  cols.forEach((c, ci) => c?.forEach((id, ri) => (pos[id] = { x: ci * (W + GX), y: (ri + (tallest - c.length) / 2) * (H + GY) })));
  const edges: LaidEdge[] = ids.flatMap((id) => [
    ...spec(id).needs.filter((p) => pos[p]).map((from) => ({ from, to: id, fork: false, a: { x: pos[from].x + W, y: pos[from].y + H / 2 }, b: { x: pos[id].x, y: pos[id].y + H / 2 } })),
    ...(spec(id).forkOf && pos[spec(id).forkOf!] ? [besideSource(id)
      ? { from: spec(id).forkOf!, to: id, fork: true, a: { x: pos[spec(id).forkOf!].x + W / 2, y: pos[spec(id).forkOf!].y + H }, b: { x: pos[id].x + W / 2, y: pos[id].y } }
      : { from: spec(id).forkOf!, to: id, fork: true, a: { x: pos[spec(id).forkOf!].x + W, y: pos[spec(id).forkOf!].y + H / 2 }, b: { x: pos[id].x, y: pos[id].y + H / 2 } }] : []),
  ]);
  return { pos, edges, width: cols.length * (W + GX) - GX, height: tallest * (H + GY) - GY };
}
