import { expect, test } from "vitest";
import { plan, RESEARCH } from "../server/engine/fixtures";
import { checkPlan } from "../server/engine/plan";
import { finalPlan } from "./plan-model";

test("removing a branch drops it from the join's needs and keeps the plan valid", () => {
  const p = finalPlan(plan(RESEARCH), new Set(["B2"]));
  expect(p.nodes.map((n) => n.id)).not.toContain("B2");
  expect(p.nodes.find((n) => n.id === "join")!.needs).toEqual(["B1", "B3"]);
  expect(checkPlan(p, [{ id: "buyer", v: 1, provider: "codex", role: "review", access: "reports" }, { id: "analyst", v: 1, provider: "claude", role: "review", access: "reports" }, { id: "lead", v: 1, provider: "claude", role: "review", access: "reports" }]).ok).toBe(true);
});

test("removing an arena candidate drops it from the judge and the selection gate", async () => {
  const { TEMPLATES, admitPlan, hostCaps } = await import("../shared/templates");
  const { PROFILES } = await import("../server/engine/fixtures");
  const p = finalPlan(TEMPLATES["arena@v1"]({ goal: "g", seed: "s", seats: ["builder", "builder", "challenger"] }), new Set(["C"]));
  expect(p.nodes.find((n) => n.id === "pick")!.select).toEqual(["A", "B"]);
  expect(admitPlan(p, PROFILES, hostCaps(true)).errors).toEqual([]);
});
