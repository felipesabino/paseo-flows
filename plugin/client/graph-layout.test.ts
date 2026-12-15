import { expect, test } from "vitest";
import type { PlanInput } from "../shared/domain";
import { created } from "../server/engine/fixtures";
import { emptyState, reduce } from "../server/engine/reduce";
import { fitNodeWidth, FORK_GX, GX, GY, H, layout, type Pt, W_MAX, W_MIN } from "./graph-layout";

const DEMO: PlanInput = { version: 1, goal: "g", done: "d", maxActive: 3, nodes: [
  { id: "B1", kind: "seat", profile: "buyer", task: "a" }, { id: "B2", kind: "seat", profile: "analyst", task: "b" },
  { id: "B3", kind: "seat", profile: "buyer", task: "c" }, { id: "join", kind: "join", task: "j", needs: ["B1", "B2", "B3"] },
] };

const FANOUT_JOIN: PlanInput = { version: 1, goal: "g", done: "d", maxActive: 3, nodes: [
  { id: "S0", kind: "seat", profile: "lead", task: "scope" },
  { id: "B1", kind: "seat", profile: "buyer", task: "a", needs: ["S0"] },
  { id: "B2", kind: "seat", profile: "analyst", task: "b", needs: ["S0"] },
  { id: "B3", kind: "seat", profile: "buyer", task: "c", needs: ["S0"] },
  { id: "join", kind: "join", task: "j", needs: ["B1", "B2", "B3"] },
] };

const flowWithForks = (...forks: string[]) => {
  let s = reduce(emptyState(), created("f1", DEMO)).state;
  for (const from of forks) s = reduce(s, { type: "node.forked", key: `fork-${from}`, flowId: "f1", at: 0, node: { id: `${from}a`, kind: "seat", task: "x", needs: [], forkOf: from, profile: "buyer" } }).state;
  return s.flows.f1;
};

/** Proper crossing: the segments cut each other at a point that is not a shared endpoint. */
const crosses = (p: Pt, q: Pt, r: Pt, s: Pt) => {
  const o = (a: Pt, b: Pt, c: Pt) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  return o(p, q, r) * o(p, q, s) < 0 && o(r, s, p) * o(r, s, q) < 0;
};

test.each([["B1"], ["B2"], ["B3"], ["B1", "B2", "B3"]])("forking %s: top-down rows, fork beside source, no crossings or overlaps", (...forks) => {
  const { edges, pos } = layout(flowWithForks(...forks));
  for (const e of edges) for (const g of edges) if (e !== g) expect(crosses(e.a, e.b, g.a, g.b), `${e.from}>${e.to} x ${g.from}>${g.to}`).toBe(false);
  const cells = Object.values(pos).map((p) => `${p.x},${p.y}`);
  expect(new Set(cells).size).toBe(cells.length);
  for (const from of forks) {
    // Fork with no needs sits right beside its source in the same row, joined by a horizontal history edge.
    expect(pos[`${from}a`].y).toBe(pos[from].y);
    expect(pos[`${from}a`].x).toBe(pos[from].x + W_MAX + FORK_GX);
    const edge = edges.find((e) => e.from === from && e.to === `${from}a`);
    expect(edge).toEqual({
      from,
      to: `${from}a`,
      fork: true,
      a: { x: pos[from].x + W_MAX, y: pos[from].y + H / 2 },
      b: { x: pos[`${from}a`].x, y: pos[`${from}a`].y + H / 2 },
    });
  }
  expect(pos.join.y).toBe(H + GY);
});

test("rows are placed top-down by dependency depth and centered horizontally; need edges go bottom-center to top-center", () => {
  const f = reduce(emptyState(), created("f2", FANOUT_JOIN)).state.flows.f2;
  const w = 180;
  const { pos, edges, width, height } = layout(f, w);

  expect(pos.S0.y).toBe(0);
  expect(pos.B1.y).toBe(H + GY);
  expect(pos.B2.y).toBe(H + GY);
  expect(pos.B3.y).toBe(H + GY);
  expect(pos.join.y).toBe(2 * (H + GY));

  expect(width).toBe(3 * w + 2 * GX);
  expect(height).toBe(3 * H + 2 * GY);

  // Single-node rows are horizontally centered across the widest row.
  expect(pos.S0.x + w / 2).toBe(width / 2);
  expect(pos.B2.x + w / 2).toBe(width / 2);
  expect(pos.join.x + w / 2).toBe(width / 2);

  // Need edges run from parent's bottom center to child's top center.
  for (const e of edges) {
    expect(e.fork).toBe(false);
    expect(e.a).toEqual({ x: pos[e.from].x + w / 2, y: pos[e.from].y + H });
    expect(e.b).toEqual({ x: pos[e.to].x + w / 2, y: pos[e.to].y });
  }
});

test("a fork that also has needs sits on a deeper row with a vertical fork edge", () => {
  let s = reduce(emptyState(), created("f3", DEMO)).state;
  s = reduce(s, { type: "node.forked", key: "fork-with-need", flowId: "f3", at: 0, node: { id: "B2n", kind: "seat", task: "after b1", needs: ["B1"], forkOf: "B2", profile: "buyer" } }).state;
  const { pos, edges } = layout(s.flows.f3, 200);
  expect(pos.B2n.y).toBe(H + GY);
  const forkEdge = edges.find((e) => e.from === "B2" && e.to === "B2n" && e.fork);
  expect(forkEdge).toEqual({
    from: "B2",
    to: "B2n",
    fork: true,
    a: { x: pos.B2.x + 100, y: pos.B2.y + H },
    b: { x: pos.B2n.x + 100, y: pos.B2n.y },
  });
});

test("fitNodeWidth clamps between 132 and 240 px based on available panel width", () => {
  const f = flowWithForks("B2"); // row 0 has 4 cards: 2 normal gaps + 1 fork gap
  const rowGaps = 2 * GX + FORK_GX;
  expect(fitNodeWidth(f, 0)).toBe(W_MAX);
  expect(fitNodeWidth(f, 1200)).toBe(W_MAX);
  expect(fitNodeWidth(f, 4 * 180 + rowGaps)).toBe(180);
  expect(fitNodeWidth(f, 400)).toBe(W_MIN);
});
