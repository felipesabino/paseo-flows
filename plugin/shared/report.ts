// The worker report contract: a turn ends with one fenced `flow-report` JSON block.
import { z } from "zod";
import { FindingSchema, PlanSchema, type Plan } from "./domain";

export const ReportSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("done"), summary: z.string().min(1).max(2000), findings: z.array(FindingSchema).max(50) }),
  z.object({ status: z.literal("question"), question: z.string().min(1).max(1000), options: z.array(z.string().min(1).max(200)).max(6).default([]), multi: z.boolean().default(false) }),
  z.object({ status: z.literal("failed"), reason: z.string().min(1).max(1000) }),
]);
export type Report = z.output<typeof ReportSchema>;

export const REPORT_CONTRACT = [
  "End your turn with exactly one fenced block tagged flow-report that holds JSON, and nothing after it:",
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

export const planContract = (goal: string, profiles: string[]) => [
  `Flows asks you to propose a plan for: ${goal}`,
  "Split the work into 2-4 independent branches if that helps; otherwise one seat. Do not start the work.",
  `Use only these profiles: ${profiles.join(", ")}.`,
  "Reply with exactly one fenced block tagged flow-plan that holds JSON, for example:",
  "```flow-plan",
  '{"version":1,"goal":"...","done":"<how we know it is finished>","maxActive":2,"nodes":[{"id":"B1","kind":"seat","profile":"<profile>","task":"..."},{"id":"join","kind":"join","task":"All branches report","needs":["B1"]}]}',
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
