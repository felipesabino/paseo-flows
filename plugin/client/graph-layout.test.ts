import { expect, test } from "vitest";
import type { PlanInput } from "../shared/domain";
import { created } from "../server/engine/fixtures";
import { emptyState, reduce } from "../server/engine/reduce";
import { layout, type Pt } from "./graph-layout";

const DEMO: PlanInput = { version: 1, goal: "g", done: "d", maxActive: 3, nodes: [
  { id: "B1", kind: "seat", profile: "buyer", task: "a" }, { id: "B2", kind: "seat", profile: "analyst", task: "b" },
  { id: "B3", kind: "seat", profile: "buyer", task: "c" }, { id: "join", kind: "join", task: "j", needs: ["B1", "B2", "B3"] },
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

test.each([["B1"], ["B2"], ["B3"], ["B1", "B2", "B3"]])("forking %s: no two edges cross and no cards overlap", (...forks) => {
  const { edges, pos } = layout(flowWithForks(...forks));
  for (const e of edges) for (const g of edges) if (e !== g) expect(crosses(e.a, e.b, g.a, g.b), `${e.from}>${e.to} x ${g.from}>${g.to}`).toBe(false);
  const cells = Object.values(pos).map((p) => `${p.x},${p.y}`);
  expect(new Set(cells).size).toBe(cells.length);
  for (const from of forks) expect(pos[`${from}a`].x).toBe(pos[from].x); // the fork sits beside its source
});
