// The text a merge sends to the origin chat. Shared so the merge preview shows exactly what the engine sends.
// The origin has no other record of the work, so the text carries summaries and accepted claims, not only ids.
import type { Flow } from "./domain";
import { branchFor, ISOLATED_ACCESS, selectionOf } from "./templates";

/** A candidate merges only once picked: losers and a "no winner" stay in the flow, never in the merge (Felipe, 2026-12-15). */
const unpicked = (f: Flow, id: string) => { const g = selectionOf(f, id); return !!g && (g.status !== "done" || g.selected !== id); };

/** The merge basis: done seats with an output newer than the last delivery. */
export function mergeBasis(f: Flow) {
  const b: Record<string, number> = {};
  for (const [id, n] of Object.entries(f.nodes)) if (n.spec.kind === "seat" && n.status === "done" && n.outputRev > (f.delivered[id] ?? 0) && !unpicked(f, id)) b[id] = n.outputRev;
  return b;
}

/** Every step ended but some output was never delivered: the flow still needs a merge, so it is not finished. */
export const readyToMerge = (f: Flow) => f.state === "done" && Object.keys(mergeBasis(f)).length > 0;

/** A source that is a picture: the delivery shows it instead of listing its path. */
export const IMAGE = /\.(png|jpe?g|gif|webp)$/i;
/** The branch of a seat's last isolated copy, if it had one. */
export const seatBranch = (f: Flow, id: string) => {
  const a = (f.nodes[id]?.attempts ?? []).map((x) => f.attempts[x]).filter((x) => x.via === "launch" && ISOLATED_ACCESS.includes(f.profiles[x.profile]?.access ?? "")).at(-1);
  return a ? branchFor(`${f.id}/${a.id}`) : undefined;
};

/** How the origin chat sends work back into the flow instead of doing it itself. Parsed by parseContinue (shared/report.ts). */
export const continueHint = (f: Flow) => [
  `To change or extend this work, do not edit it here: end your reply with one flow-continue block and Flows runs it in the same flow (${f.id}).`,
  "```flow-continue",
  `{"flowId":"${f.id}","steps":[{"type":"fork","node":{"id":"D1b","kind":"seat","task":"<the change>","forkOf":"D1"}},{"type":"add","node":{"id":"V2","kind":"seat","profile":"verifier","task":"<check D1b>","needs":["D1b"]}}]}`,
  "```",
  'A fork starts from the forked step\'s branch; an added seat starts from the one isolated step it needs. {"type":"followup","node":"D1","text":"..."} reaches the same session while its copy is live.',
].join("\n");

/** The digest a merge sends to the origin chat: one block per seat, accepted claims, pictures, then how to continue.
 *  File sources and limits stay in the Flows screen; web sources stay, since the origin has no other record of them. */
export function composeDelivery(f: Flow, basis: Record<string, number>, decisions: Record<string, string>) {
  const by = (d: string) => Object.entries(decisions).filter(([, v]) => v === d).map(([k]) => k);
  const missing = Object.values(f.nodes).filter((n) => n.spec.kind === "seat" && !(n.spec.id in basis) && n.status !== "done").map((n) => n.spec.id);
  const seats = Object.entries(basis).flatMap(([id, rev]) => {
    const n = f.nodes[id];
    const branch = seatBranch(f, id);
    const accepted = (n?.findings ?? []).filter((x) => decisions[x.id] === "accept");
    // A relative picture lives on the seat's branch: "branch:path", which the adapter copies out before the copy is archived.
    const pictures = accepted.flatMap((x) => x.sources.filter((s) => IMAGE.test(s)).map((s) => `![${x.id}](${s.startsWith("/") ? `file://${s}` : branch ? `${branch}:${s}` : s})`));
    return [
      ``,
      `**${id} r${rev}**${branch ? ` · \`${branch}\`` : ""}${n?.summary ? ` · ${n.summary}` : ""}`,
      ...accepted.map((x) => { const web = x.sources.filter((s) => /^https?:/.test(s)); return `- ${x.claim}${web.length ? ` (${web.join(", ")})` : ""}`; }),
      ...pictures,
    ];
  });
  const others = (["defer", "reject", "challenge"] as const).filter((d) => by(d).length).map((d) => `${d === "defer" ? "Deferred" : d === "reject" ? "Rejected" : "Challenged"}: ${by(d).join(", ")}.`);
  return [
    `Flow update · ${f.plan.goal.split(/(?<=\.)\s/)[0].slice(0, 160)} · plan r${f.planRev}`,
    ...(missing.length ? [`Not included yet: ${missing.join(", ")}.`] : []),
    ...seats,
    ``,
    ...(others.length ? [others.join(" ")] : []),
    `Sources, limits and the full tasks are in the Flows screen.`,
    ``,
    continueHint(f),
  ].join("\n");
}
