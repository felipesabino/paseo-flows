// Adapter over the Paseo SDK. Uses only APIs proven in step 1 (docs/step1-capabilities.md).
import type { PaseoApi } from "@getpaseo/client";
import { createHash } from "node:crypto";
import type { PluginHookEvents } from "@getpaseo/plugin/server";
import type { Command, TurnUsage } from "../shared/domain";
import { REPORT_CONTRACT, REPORT_TOOL } from "../shared/report";
import type { Adapter, CheckResult, Inspection } from "./engine/runner";
import { DefiniteFailure } from "./engine/runner";
import { runScript } from "./scripts";

/** A stable UUID per operation, so a send can be found in the timeline after a lost receipt. */
export function messageIdFor(opKey: string) {
  const h = createHash("sha256").update(opKey).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// shortcut: classifies daemon errors by message text; replace when the SDK exposes error codes.
const definite = (e: unknown) => /invalid|not found|unknown provider|unsupported|not allowed|archived/i.test(e instanceof Error ? e.message : String(e));

type Entry = { item?: { type?: string; text?: string; messageId?: string } };

export class PaseoAdapter implements Adapter {
  constructor(private paseo: PaseoApi, private origin: (flowId: string) => { workspaceId: string; agentId: string } | undefined) {}

  async launch(cmd: Extract<Command, { kind: "launch" }>) {
    const o = this.origin(cmd.flowId);
    if (!o) throw new DefiniteFailure(`Flow ${cmd.flowId} has no origin.`);
    const p = cmd.profile;
    // Contract 3: block a launch whose isolation is unavailable. Creating worktrees for live seats is the step 5 live work.
    if (cmd.isolation) throw new DefiniteFailure(`${p.id} needs an isolated copy (${cmd.isolation.access}); live runs cannot create one yet.`);
    try {
      const a = await this.paseo.workspaces.ref(o.workspaceId).agents.create({
        // Pre-approves only the plugin's own report tool; every other tool still asks. Claude names it mcp__paseo__flow_report (seen live).
        config: { provider: p.model ? `${p.provider}/${p.model}` : p.provider, toolPolicy: { preapproved: [{ kind: "mcp", server: "paseo", tool: REPORT_TOOL }, { kind: "tool", name: REPORT_TOOL }] } },
        ...(o.agentId ? { parent: o.agentId } : {}), // a flow made without an origin chat has no parent
        title: `${cmd.attemptId} · ${p.id}`,
        metadata: cmd.metadata,
        prompt: `${cmd.brief}\n\n${REPORT_CONTRACT}`,
        idempotencyKey: cmd.opKey,
      });
      return { agentId: a.id };
    } catch (e) {
      throw definite(e) ? new DefiniteFailure(String(e instanceof Error ? e.message : e)) : e;
    }
  }

  async send(cmd: Extract<Command, { kind: "send" }>) {
    await this.post(cmd.agentId, `${cmd.text}\n\nReport with the flow_report tool (or a flow-report block if the tool is missing), as before.`, cmd.opKey);
  }

  async deliver(cmd: Extract<Command, { kind: "deliver" }>) {
    await this.post(cmd.agentId, cmd.text, cmd.opKey);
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
    return runScript(cmd.cwd, cmd.script);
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

  private async post(agentId: string, text: string, opKey: string) {
    try {
      await this.paseo.agents.ref(agentId).send(text, { activeTurnBehavior: "queue", messageId: messageIdFor(opKey) });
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

/** Tool name and a short view of what it wants to do, for the Inbox. */
export function describePermission(r: PermissionRequest) {
  const shell = r.detail?.type === "shell" ? r.detail.command : undefined;
  const what = shell ?? r.title ?? r.description ?? (r.input ? JSON.stringify(r.input) : "");
  return { tool: r.name, summary: what.length > 160 ? `${what.slice(0, 159)}…` : what };
}

/** The usage the host reports for the agent's last turn. Cost is kept as reported; the client decides whether to show it. */
export async function lastTurnUsage(paseo: PaseoApi, agentId: string): Promise<TurnUsage | undefined> {
  const u = (await paseo.agents.ref(agentId).refresh())?.agent.lastUsage;
  if (!u) return undefined;
  return { inputTokens: u.inputTokens, cachedInputTokens: u.cachedInputTokens, outputTokens: u.outputTokens, costUsd: u.totalCostUsd };
}
