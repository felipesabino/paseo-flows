import { expect, test } from "vitest";
import { plan, RESEARCH } from "../server/engine/fixtures";
import { checkPlan } from "../server/engine/plan";
import { finalPlan } from "./plan-model";

test("removing a branch drops it from the join's needs and keeps the plan valid", () => {
  const p = finalPlan(plan(RESEARCH), new Set(["B2"]));
  expect(p.nodes.map((n) => n.id)).not.toContain("B2");
  expect(p.nodes.find((n) => n.id === "join")!.needs).toEqual(["B1", "B3"]);
  expect(checkPlan(p, [{ id: "buyer", v: 1, provider: "codex", role: "r", access: "a" }, { id: "analyst", v: 1, provider: "claude", role: "r", access: "a" }, { id: "lead", v: 1, provider: "claude", role: "r", access: "a" }]).ok).toBe(true);
});
