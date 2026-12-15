// The worker report contract: a seat calls the flow_report tool; a fenced `flow-report` JSON block is the fallback.
import { z } from "zod";
import { FindingSchema, PlanNodeSchema, PlanSchema, type Flow, type Node, type Plan, type Profile } from "./domain";
import { NEXT_FLOW_HANDOFF } from "./templates";

export const ReportSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("done"), summary: z.string().min(1).max(6000), findings: z.array(FindingSchema).max(50) }),
  z.object({ status: z.literal("question"), question: z.string().min(1).max(1000), options: z.array(z.string().min(1).max(200)).max(6).default([]), multi: z.boolean().default(false) }),
  z.object({ status: z.literal("failed"), reason: z.string().min(1).max(1000) }),
]);
export type Report = z.output<typeof ReportSchema>;

export const REPORT_TOOL = "flow_report";
/**
 * The tool's input. Providers need an object at the schema root, and ReportSchema's root is a union,
 * so the tool takes this flat object and execute() validates it with ReportSchema.
 */
export const ReportToolInput = z.object({
  status: z.enum(["done", "question", "failed"]),
  summary: z.string().optional().describe("done: 2-4 sentences"),
  findings: z.array(FindingSchema).optional().describe("done: one claim each, with sources and limits; verifier seats set verdict 'passed' or 'rejected'; may be empty"),
  question: z.string().optional().describe("question: what you need decided"),
  options: z.array(z.string()).optional().describe("question: 2-6 short options"),
  multi: z.boolean().optional().describe("question: true if several options may be picked"),
  reason: z.string().optional().describe("failed: why you cannot finish"),
});

export const REPORT_CONTRACT = [
  `When you finish, call the ${REPORT_TOOL} tool once with your report, then end your turn. Calling it again in the same turn replaces the report.`,
  `Only if the ${REPORT_TOOL} tool is not available, end your turn instead with exactly one fenced block tagged flow-report that holds the same JSON, and nothing after it:`,
  "```flow-report",
  '{"status":"done","summary":"<2-4 sentences>","findings":[{"id":"F-<step>-1","claim":"<one claim>","sources":["<url or source id>"],"limits":"<what is not verified>"}]}',
  "```",
  'If you need a decision, use {"status":"question","question":"...","options":["...","..."],"multi":false} instead. If you cannot finish, use {"status":"failed","reason":"..."}.',
  "An empty findings list is a valid result when you found no evidence. Do not invent sources. Verifier seats: set verdict \"rejected\" on any finding that fails a check (or \"passed\" when it passes).",
].join("\n");

/** Reads the last flow-report block. Missing or invalid means the turn did not report: never treated as done. */
export function parseReport(text: string | null | undefined): { ok: true; report: Report } | { ok: false; error: string } {
  if (!text) return { ok: false, error: "The turn has no final message." };
  const blocks = [...text.matchAll(/```flow-report\s*\n([\s\S]*?)```/g)];
  if (!blocks.length) return { ok: false, error: "The final message has no flow-report block." };
  let json: unknown;
  try { json = JSON.parse(blocks[blocks.length - 1][1]); } catch { return { ok: false, error: "The flow-report block is not valid JSON." }; }
  const r = ReportSchema.safeParse(json);
  return r.success ? { ok: true, report: r.data } : { ok: false, error: `The flow-report block is invalid: ${r.error.issues[0]?.path.join(".")} ${r.error.issues[0]?.message}` };
}

/** One line per profile so the planner knows when to pick it: id, role, access, and the first sentence of its instructions. */
const profileLine = (p: Pick<Profile, "id" | "role" | "access" | "instructions">) => {
  const use = p.instructions?.split(/(?<=\.)\s/)[0]?.slice(0, 200);
  return `- ${p.id}: ${p.role}, ${p.access}${use ? `. ${use}` : ""}`;
};

export const planContract = (goal: string, profiles: Pick<Profile, "id" | "role" | "access" | "instructions">[]) => [
  `Flows asks you to propose a plan for: ${goal}`,
  "Split the work into 2-4 independent branches if that helps; otherwise one seat. Do not start the work.",
  "Use only these profiles:",
  ...profiles.map(profileLine),
  "Aim for finished work, not a first draft: the plan should end with nothing left for this chat to do by hand.",
  "Each seat must name a deliverable and a verification check. Put them in a `check` object: `{\"deliverable\":\"<repo-relative path>\",\"verify\":\"<command or criterion>\"}`. The seat's deliverable must be committed on its branch with a clean tree, or the engine rejects it.",
  `End the plan with one acceptance seat that needs every other step: lead if listed, else a review profile. Its task: compare the evidence with the plan's done, opening each screenshot from its branch (git show <branch>:<path>), then report what is complete, what is missing, and each open decision with a recommendation. ${NEXT_FLOW_HANDOFF}`,
  "A seat that checks one other seat's work starts from that seat's branch. When a step needs a running app, tell it to reuse the method an earlier step reported.",
  "Reply with exactly one fenced block tagged flow-plan that holds JSON, for example:",
  "```flow-plan",
  '{"version":1,"goal":"...","done":"<how we know it is finished>","maxActive":2,"nodes":[{"id":"B1","kind":"seat","profile":"<profile>","task":"...","done":"<how we know this step is finished>","check":{"deliverable":"src/feature.ts","verify":"npm test -- feature.test.ts passes"}},{"id":"accept","kind":"seat","profile":"lead","task":"Compare the evidence with done; list what is missing and the open decisions","needs":["B1"]}]}',
  "```",
].join("\n");

export function parsePlan(text: string | null | undefined): { ok: true; plan: Plan } | { ok: false; error: string } {
  const blocks = [...(text ?? "").matchAll(/```flow-plan\s*\n([\s\S]*?)```/g)];
  if (!blocks.length) return { ok: false, error: "The reply has no flow-plan block." };
  let json: unknown;
  try { json = JSON.parse(blocks[blocks.length - 1][1]); } catch { return { ok: false, error: "The flow-plan block is not valid JSON." }; }
  const r = PlanSchema.safeParse(json);
  return r.success ? { ok: true, plan: r.data } : { ok: false, error: `The flow-plan block is invalid: ${r.error.issues[0]?.path.join(".")} ${r.error.issues[0]?.message}` };
}

const PLAN_BLOCK_RE = /```flow-plan\s*\n[\s\S]*?```/g;

/** Parses an optional next flow-plan block from a seat report. Returns null when no block is present. */
export function parseNextPlan(text: string | null | undefined): { ok: true; plan: Plan } | { ok: false; error: string } | null {
  if (!text || !/```flow-plan\s*\n[\s\S]*?```/.test(text)) return null;
  return parsePlan(text);
}

/** Strips fenced flow-plan blocks from prose so the UI can show the parsed draft card cleanly. */
export function stripPlanBlocks(text: string): string {
  return text.replace(PLAN_BLOCK_RE, "").replace(/\n{3,}/g, "\n\n").trim();
}

export type NextPlanResult =
  | { status: "none" }
  | { status: "valid"; plan: Plan; source: "summary" | "finding"; findingId?: string }
  | { status: "invalid"; error: string; source: "summary" | "finding"; findingId?: string };

/** Extracts a next flow-plan draft from a seat's summary or findings. */
export function nextPlanFromNode(n: Pick<Node, "summary" | "findings"> | undefined): NextPlanResult {
  if (!n) return { status: "none" };
  const fromSummary = parseNextPlan(n.summary);
  if (fromSummary) return fromSummary.ok ? { status: "valid", plan: fromSummary.plan, source: "summary" } : { status: "invalid", error: fromSummary.error, source: "summary" };
  for (const f of [...(n.findings ?? [])].reverse()) {
    const fromClaim = parseNextPlan(f.claim);
    if (fromClaim) return fromClaim.ok ? { status: "valid", plan: fromClaim.plan, source: "finding", findingId: f.id } : { status: "invalid", error: fromClaim.error, source: "finding", findingId: f.id };
    const fromLimits = parseNextPlan(f.limits);
    if (fromLimits) return fromLimits.ok ? { status: "valid", plan: fromLimits.plan, source: "finding", findingId: f.id } : { status: "invalid", error: fromLimits.error, source: "finding", findingId: f.id };
  }
  return { status: "none" };
}

/** Finds the latest valid next flow-plan draft across done seats of a flow (reverse topological order). */
export function findNextFlowPlan(f: Flow): { nodeId: string; plan: Plan } | undefined {
  for (const id of [...f.order].reverse()) {
    const n = f.nodes[id];
    if (!n || n.spec.kind !== "seat" || n.status !== "done") continue;
    const r = nextPlanFromNode(n);
    if (r.status === "valid") return { nodeId: id, plan: r.plan };
  }
  return undefined;
}

/** An origin chat sends feedback back into its flow (shared/delivery.ts continueHint): follow up, fork or add seats. */
export const ContinueSchema = z.object({
  flowId: z.string(),
  steps: z.array(z.discriminatedUnion("type", [
    z.object({ type: z.literal("followup"), node: z.string(), text: z.string().min(1).max(4000) }),
    z.object({ type: z.literal("fork"), node: PlanNodeSchema }),
    z.object({ type: z.literal("add"), node: PlanNodeSchema }),
  ])).min(1).max(8),
});
export type Continue = z.output<typeof ContinueSchema>;

/** The last flow-continue block, or null when the reply has none (most turns of an origin chat). */
export function parseContinue(text: string | null | undefined): { ok: true; value: Continue } | { ok: false; error: string } | null {
  const blocks = [...(text ?? "").matchAll(/```flow-continue\s*\n([\s\S]*?)```/g)];
  if (!blocks.length) return null;
  let json: unknown;
  try { json = JSON.parse(blocks[blocks.length - 1][1]); } catch { return { ok: false, error: "The flow-continue block is not valid JSON." }; }
  const r = ContinueSchema.safeParse(json);
  return r.success ? { ok: true, value: r.data } : { ok: false, error: `The flow-continue block is invalid: ${r.error.issues[0]?.path.join(".")} ${r.error.issues[0]?.message}` };
}
