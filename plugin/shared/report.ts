// The worker report contract: a seat calls the flow_report tool; a fenced `flow-report` JSON block is the fallback.
import { z } from "zod";
import { FindingSchema, PlanSchema, type Plan, type Profile } from "./domain";

export const ReportSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("done"), summary: z.string().min(1).max(2000), findings: z.array(FindingSchema).max(50) }),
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
  findings: z.array(FindingSchema).optional().describe("done: one claim each, with sources and limits; may be empty"),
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
  "An empty findings list is a valid result when you found no evidence. Do not invent sources.",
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
  "Reply with exactly one fenced block tagged flow-plan that holds JSON, for example:",
  "```flow-plan",
  '{"version":1,"goal":"...","done":"<how we know it is finished>","maxActive":2,"nodes":[{"id":"B1","kind":"seat","profile":"<profile>","task":"...","done":"<how we know this step is finished>"},{"id":"join","kind":"join","task":"All branches report","needs":["B1"]}]}',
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
