// Adapter over the Paseo SDK. Uses only APIs proven in step 1 (docs/step1-capabilities.md).
import type { PaseoApi } from "@getpaseo/client";
import { createHash } from "node:crypto";
import type { PluginHookEvents } from "@getpaseo/plugin/server";
import type { Command, TurnUsage } from "../shared/domain";
import { REPORT_CONTRACT, REPORT_TOOL } from "../shared/report";
import type { Adapter, CheckResult, Inspection } from "./engine/runner";
import { DefiniteFailure } from "./engine/runner";
import { runScript } from "./scripts";
import { blindDiffSection } from "./blind-diff";
import { branchFor, hideModel } from "../shared/templates";
import { deleteSeatBranches } from "./seat-branches";
import { type ExecItem, executionOf } from "../shared/execution";
import { keepPictures, type Picture } from "./pictures";
import { preapprovedFor, seatMode } from "../shared/modes";

/** A stable UUID per operation, so a send can be found in the timeline after a lost receipt. */
export function messageIdFor(opKey: string) {
  const h = createHash("sha256").update(opKey).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// shortcut: classifies daemon errors by message text; replace when the SDK exposes error codes.
const definite = (e: unknown) => /invalid|not found|unknown provider|unsupported|not allowed|archived/i.test(e instanceof Error ? e.message : String(e));

type Entry = { item?: { type?: string; text?: string; messageId?: string } };
type Origin = { workspaceId: string; agentId: string; cwd?: string };

/** Same text for every isolated seat, so candidates keep identical prompts. Uncommitted work is lost when the copy is archived. */
export const COPY_RULES = "Your working directory is your own git worktree on its own branch. Work and run commands only there; never write the origin checkout or another worktree. Commit your changes on this branch before you report, and name the commit in your summary. Add no Co-Authored-By or other trailer naming a tool or model to your commits.";

export class PaseoAdapter implements Adapter {
  /** `media`: where delivered pictures are kept (pictures.ts); none in tests that do not deliver pictures. */
  constructor(private paseo: PaseoApi, private origin: (flowId: string) => Origin | undefined, private media?: string) {}

  async launch(cmd: Extract<Command, { kind: "launch" }>) {
    const o = this.origin(cmd.flowId);
    if (!o) throw new DefiniteFailure(`Flow ${cmd.flowId} has no origin.`);
    const p = cmd.profile;
    // Contract 3: an isolated seat runs only in its own worktree; without a checkout to copy, the launch is refused.
    if (cmd.isolation && !o.cwd) throw new DefiniteFailure(`${p.id} needs an isolated copy (${cmd.isolation.access}), but the origin has no checkout directory.`);
    try {
      const workspaceId = cmd.isolation ? await this.seatCopy(cmd, o.cwd!) : o.workspaceId;
      const diffs = cmd.blindDiffs?.length && o.cwd ? `${await blindDiffSection(o.cwd, cmd.blindDiffs.map((d) => ({ label: d.label, branch: branchFor(d.key) })))}\n\n` : "";
      const mode = seatMode(await this.originMode(o.agentId), p.provider);
      const a = await this.paseo.workspaces.ref(workspaceId).agents.create({
        // Pre-approves the report tool (Claude names it mcp__paseo__flow_report, seen live) and, for web seats, web search and fetch.
        config: { provider: p.model ? `${p.provider}/${p.model}` : p.provider, ...(mode.modeId ? { modeId: mode.modeId } : {}), toolPolicy: { preapproved: preapprovedFor(p.access, REPORT_TOOL) } },
        ...(o.agentId ? { parent: o.agentId } : {}), // a flow made without an origin chat has no parent
        title: `${cmd.attemptId} · ${p.id}`,
        metadata: cmd.metadata,
        prompt: `${cmd.brief}\n\n${diffs}${cmd.isolation ? `${COPY_RULES}\n\n` : ""}${REPORT_CONTRACT}`,
        idempotencyKey: cmd.isolation ? `${cmd.opKey}/agent` : cmd.opKey, // the copy's workspace holds the opKey itself
      });
      return { agentId: a.id, mode: mode.text };
    } catch (e) {
      throw definite(e) ? new DefiniteFailure(String(e instanceof Error ? e.message : e)) : e;
    }
  }

  /** The origin chat's provider and current mode. Unreadable → undefined, so the seat gets the provider default. */
  private async originMode(agentId: string) {
    if (!agentId) return undefined;
    try {
      const a = (await this.paseo.agents.ref(agentId).refresh())?.agent;
      return a ? { provider: a.provider, modeId: a.currentModeId } : undefined;
    } catch {
      return undefined;
    }
  }

  /** The seat's worktree workspace: found by its launch key (a retry after a crash), else created from the origin checkout.
   *  Lookup first, because the daemon honours `idempotencyKey` only when it has workspace receipts. */
  private async seatCopy(cmd: Extract<Command, { kind: "launch" }>, cwd: string): Promise<string> {
    const iso = cmd.isolation!;
    const branch = branchFor(iso.key);
    const found = (await this.seatWorkspaces()).find((w) => w.metadata?.["flow.op"] === cmd.opKey || w.branch === branch);
    if (found) return found.id;
    const ws = await this.paseo.workspaces.create({
      source: { kind: "worktree", cwd, action: "branch-off", branchName: branch, worktreeSlug: branch.slice(6).replace(/\//g, "-"), ...(iso.from ? { baseBranch: `refs/heads/${branchFor(iso.from)}` } : {}) },
      title: `${cmd.attemptId} · copy`,
      metadata: { "flow.id": cmd.flowId, "flow.op": cmd.opKey, "flow.copy": iso.key },
      background: true,
      idempotencyKey: cmd.opKey,
    });
    return ws.id;
  }

  private async seatWorkspaces() {
    const l = await this.paseo.workspaces.list({ includeBackground: true, filter: { includeBackground: true } } as never);
    return l.entries.filter((w) => typeof w.metadata?.["flow.copy"] === "string" || typeof w.metadata?.["flow.op"] === "string" || w.branch?.startsWith("flows/"));
  }

  async cleanup(cmd: Extract<Command, { kind: "cleanup" }>) {
    const origin = this.origin(cmd.flowId)?.workspaceId;
    for (const w of await this.seatWorkspaces()) {
      const mine = w.metadata?.["flow.id"] === cmd.flowId || w.branch?.startsWith(`${branchFor(cmd.flowId)}/`);
      if (!mine || w.id === origin) continue; // only this flow's seat copies, never the origin
      try {
        const r = await this.paseo.workspaces.archive(w.id);
        if (r.error && !/archived|not found/i.test(r.error)) throw new Error(r.error);
      } catch (e) {
        if (!/archived|not found/i.test(e instanceof Error ? e.message : String(e))) throw e;
      }
    }
  }

  async deleteBranches(cmd: Extract<Command, { kind: "delete_branches" }>) {
    const cwd = this.origin(cmd.flowId)?.cwd;
    if (!cwd) throw new DefiniteFailure("The origin has no checkout directory, so Flows cannot find its branches.");
    return deleteSeatBranches(cwd, cmd.flowId, cmd.branches);
  }

  async send(cmd: Extract<Command, { kind: "send" }>) {
    await this.post(cmd.agentId, `${cmd.text}\n\nReport with the flow_report tool (or a flow-report block if the tool is missing), as before.`, cmd.opKey);
  }

  async deliver(cmd: Extract<Command, { kind: "deliver" }>) {
    const { text, images } = this.media ? await keepPictures(cmd.text, cmd.flowId, this.media, this.origin(cmd.flowId)?.cwd) : { text: cmd.text, images: [] };
    await this.post(cmd.agentId, text, cmd.opKey, images);
    return { receipt: messageIdFor(cmd.opKey) };
  }

  async permit(cmd: Extract<Command, { kind: "permit" }>) {
    const h = this.paseo.agents.ref(cmd.agentId);
    if (!(await pendingPermissions(this.paseo, cmd.agentId)).some((r) => r.id === cmd.requestId)) return { already: true };
    try {
      await h.respondToPermission({ requestId: cmd.requestId, response: cmd.behavior === "allow" ? { behavior: "allow" } : { behavior: "deny", ...(cmd.message ? { message: cmd.message } : {}) } });
    } catch (e) {
      throw definite(e) ? new DefiniteFailure(String(e instanceof Error ? e.message : e)) : e;
    }
    return { already: false };
  }

  async check(cmd: Extract<Command, { kind: "check" }>): Promise<CheckResult> {
    if (!cmd.script) throw new Error("This wait names no script; an unknown check result is never success.");
    if (!cmd.cwd) return { ok: true, remote: "failed", reason: "The origin workspace directory is unknown, so the script cannot run." };
    return runScript(cmd.cwd, cmd.script, undefined, { FLOW_ID: cmd.flowId });
  }

  async inspect(cmd: Command): Promise<Inspection> {
    if (cmd.kind === "launch") {
      const l = await this.paseo.agents.list({ filter: { includeBackground: true, includeArchived: true } } as never);
      const hit = l.entries.map((e) => (e as unknown as { agent?: { id: string; metadata?: Record<string, unknown> } }).agent).find((a) => a?.metadata?.["flow.op"] === cmd.opKey);
      return hit ? { found: true, agentId: hit.id } : { found: false };
    }
    if (cmd.kind === "send" || cmd.kind === "deliver") {
      const id = messageIdFor(cmd.opKey);
      const t = await this.paseo.agents.ref(cmd.agentId).timeline.refetch({ direction: "tail", limit: 200 } as never);
      const found = ((t as unknown as { entries?: Entry[] }).entries ?? []).some((e) => e.item?.type === "user_message" && e.item.messageId === id);
      return found ? { found: true, receipt: id } : { found: false };
    }
    if (cmd.kind === "permit") {
      const pending = (await pendingPermissions(this.paseo, cmd.agentId)).some((r) => r.id === cmd.requestId);
      return pending ? { found: false } : { found: true };
    }
    return { found: false };
  }

  private async post(agentId: string, text: string, opKey: string, images: Picture[] = []) {
    try {
      await this.paseo.agents.ref(agentId).send(text, { activeTurnBehavior: "queue", messageId: messageIdFor(opKey), ...(images.length ? { images } : {}) });
    } catch (e) {
      throw definite(e) ? new DefiniteFailure(String(e instanceof Error ? e.message : e)) : e;
    }
  }
}

/** The origin workspace's checkout directory; the origin agent's cwd if the workspace does not say. */
export async function workspaceDir(paseo: PaseoApi, workspaceId: string, agentId: string): Promise<string | undefined> {
  const w = await paseo.workspaces.ref(workspaceId).refresh().catch(() => null);
  if (w?.workspaceDirectory) return w.workspaceDirectory;
  return agentId ? (await paseo.agents.ref(agentId).refresh().catch(() => null))?.agent.cwd ?? undefined : undefined;
}

/** The assistant text of the agent's last turn: every assistant message after the last user message. */
export async function lastTurnText(paseo: PaseoApi, agentId: string): Promise<string> {
  const t = await paseo.agents.ref(agentId).timeline.refetch({ direction: "tail", limit: 40, wholeTurns: true } as never);
  const entries = (t as unknown as { entries?: Entry[] }).entries ?? [];
  const lastUser = entries.map((e) => e.item?.type).lastIndexOf("user_message");
  return entries.slice(lastUser + 1).filter((e) => e.item?.type === "assistant_message").map((e) => e.item?.text ?? "").join("\n");
}

type PermissionRequest = PluginHookEvents["agent.permission.before"]["request"];

export async function pendingPermissions(paseo: PaseoApi, agentId: string): Promise<PermissionRequest[]> {
  return ((await paseo.agents.ref(agentId).refresh())?.agent.pendingPermissions ?? []) as PermissionRequest[];
}

const KIND_LABEL: Record<string, string> = { shell: "Shell command", read: "File read", edit: "File edit", write: "File write", search: "Search", fetch: "Web fetch" };

/** A neutral tool label and what it wants to do, for the Inbox. Never the provider's tool name (Bash vs CodexBash), so a
 *  blind candidate's card cannot reveal its provider. `blind` also drops free text and hides provider and model names. */
export function describePermission(r: PermissionRequest, blind = false) {
  const d = r.detail;
  const target = d?.type === "shell" ? d.command : d?.type === "read" || d?.type === "edit" || d?.type === "write" ? d.filePath : d?.type === "search" ? d.query : d?.type === "fetch" ? d.url : undefined;
  const tool = (d && KIND_LABEL[d.type]) ?? (r.mcp ? `Tool ${r.mcp.tool}` : "Tool call");
  const free = r.title ?? r.description ?? (r.input ? JSON.stringify(r.input) : "");
  const what = blind ? hideModel(target ?? "") : (target ?? free);
  return { tool, summary: what.length > 160 ? `${what.slice(0, 159)}…` : what };
}

/** The usage the host reports for the agent's last turn. Cost is kept as reported; the client decides whether to show it. */
export async function lastTurnUsage(paseo: PaseoApi, agentId: string): Promise<TurnUsage | undefined> {
  const u = (await paseo.agents.ref(agentId).refresh())?.agent.lastUsage;
  if (!u) return undefined;
  return { inputTokens: u.inputTokens, cachedInputTokens: u.cachedInputTokens, outputTokens: u.outputTokens, costUsd: u.totalCostUsd };
}

const TIMELINE_PAGE = 500;
const TIMELINE_PAGES = 20; // shortcut: reads at most 10k entries per seat; page further if a seat ever outgrows it
/** The seat session's subagents and background tasks, read page by page from the newest entry back to the oldest. */
export async function seatExecution(paseo: PaseoApi, agentId: string): Promise<ExecItem[]> {
  const t = paseo.agents.ref(agentId).timeline;
  const pages: unknown[][] = [];
  let p = await t.refetch({ direction: "tail", limit: TIMELINE_PAGE });
  pages.unshift(p.entries);
  while (p.hasOlder && p.startCursor && pages.length < TIMELINE_PAGES) {
    p = await t.refetch({ direction: "before", cursor: p.startCursor, limit: TIMELINE_PAGE });
    pages.unshift(p.entries);
  }
  return executionOf(pages.flat() as Parameters<typeof executionOf>[0]);
}
