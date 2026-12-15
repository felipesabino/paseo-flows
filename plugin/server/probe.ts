// Step 1 probe (test-only): drive host capability checks from a request file, write results as JSON.
// Runs only while ~/.paseo-flows-probe/enabled exists (private 0700 folder). Write {"kind": "..."} to request.json there.
import type { PaseoApi } from "@getpaseo/client";
import { mkdirSync, readFileSync, rmSync, watch, writeFileSync, existsSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { scrub } from "./log";

export const PROBE_DIR = `${homedir()}/.paseo-flows-probe`;
export const probeEnabled = () => existsSync(`${PROBE_DIR}/enabled`);
const FLOW = { "flow.id": "probe" };
type Log = (step: string, data?: unknown) => void;
type Paseo = PaseoApi;

export const turnEvents: unknown[] = [];

async function discover(p: Paseo, log: Log) {
  log("node", process.version);
  try { const mod = "node:sqlite"; await import(mod); log("node:sqlite", "importable"); } catch (e) { log("node:sqlite", String(e)); }
  log("providers", await p.providers.listAvailable());
  for (const prov of ["claude", "codex"]) {
    const m = await p.providers.listModels(prov as never).catch((e) => String(e));
    log(`models.${prov}`, m);
    log(`modes.${prov}`, await p.providers.listModes(prov as never).catch((e) => String(e)));
  }
}

async function oneShot(p: Paseo, log: Log, provider: string, cwd: string) {
  const t0 = Date.now();
  const a = await p.agents.create({ config: { provider }, cwd, title: `flows probe ${provider}`, background: true, metadata: FLOW, prompt: "Reply with the single word PONG and nothing else. Do not use tools." });
  log("created", { id: a.id, ms: Date.now() - t0 });
  const r1 = await a.waitForFinish(120_000);
  log("first turn", { status: r1.status, lastMessage: r1.lastMessage, error: r1.error, usage: a.lastUsage });
  return a;
}

async function claudeLifecycle(p: Paseo, log: Log, model: string, cwd: string) {
  const a = await oneShot(p, log, model, cwd);
  const r2 = await a.run("Reply with the single word PING2 and nothing else.", { timeoutMs: 120_000 } as never);
  log("follow-up same session", { sameAgent: true, id: a.id, status: r2.status, lastMessage: r2.lastMessage });
  await a.send("Write a numbered list from 1 to 400, one number per line. Do not use tools.");
  await new Promise((r) => setTimeout(r, 2500));
  await a.refresh();
  log("busy before queue", { status: a.status, activeTurn: a.activeTurn });
  await a.send("Reply QUEUED-OK only.", { activeTurnBehavior: "queue" } as never).then(() => log("queue send", "accepted"), (e) => log("queue send", String(e)));
  await a.refresh();
  log("queue after send", { status: a.status, queue: (a.current() as unknown as { queue?: unknown })?.queue ?? "n/a" });
  const tCancel = Date.now();
  await a.reload().then((x) => log("reload (interrupt)", { ms: Date.now() - tCancel, status: x?.agent?.status ?? a.status }), (e) => log("reload (interrupt)", String(e)));
  await new Promise((r) => setTimeout(r, 3000));
  await a.refresh();
  log("after interrupt", { status: a.status, lastError: a.lastError });
  const tail = await a.timeline.refetch({ direction: "tail", limit: 6, wholeTurns: true } as never).catch((e) => String(e));
  log("timeline tail", tail);
  log("archive", await a.archive());
}

async function permission(p: Paseo, log: Log, model: string, cwd: string, modeId: string) {
  const a = await p.agents.create({ config: { provider: model, modeId }, cwd, title: "flows probe permission", background: true, metadata: FLOW, prompt: "Use the Write tool to create a file named probe-note.txt containing the word hello. Then reply DONE." });
  log("created", { id: a.id, modeId });
  const listed = await p.agents.list();
  log("list entries matching flow.id", listed.entries.map((e) => (e as unknown as { agent?: { id: string; metadata?: Record<string, unknown> } }).agent ?? (e as unknown as { id: string; metadata?: Record<string, unknown> })).filter((x) => x.metadata?.["flow.id"] === "probe").map((x) => x.id));
  const r = await a.waitForFinish(120_000);
  log("finish", { status: r.status, lastMessage: r.lastMessage, pending: a.pendingPermissions });
  const req = (a.pendingPermissions ?? [])[0] as { id?: string } | undefined;
  if (req?.id) {
    await a.respondToPermission({ requestId: req.id, response: { behavior: "deny", message: "Probe: denied on purpose." } } as never).then(() => log("deny", "sent"), (e) => log("deny", String(e)));
    const r2 = await a.waitForFinish(120_000);
    log("after deny", { status: r2.status, lastMessage: r2.lastMessage });
  }
  log("archive", await a.archive());
}

async function startForReconnect(p: Paseo, log: Log, model: string, cwd: string) {
  const a = await p.agents.create({ config: { provider: model }, cwd, title: "flows probe reconnect", background: true, metadata: FLOW, prompt: "Write a numbered list from 1 to 150, one number per line, then the word DONE. Do not use tools." });
  writeFileSync(`${PROBE_DIR}/reconnect-agent.json`, JSON.stringify({ id: a.id, at: new Date().toISOString() }));
  log("started; reload the plugin now", { id: a.id });
}

async function reattach(p: Paseo, log: Log) {
  const { id } = JSON.parse(readFileSync(`${PROBE_DIR}/reconnect-agent.json`, "utf8"));
  const listed = await p.agents.list({ includeArchived: false } as never).catch((e) => String(e));
  const ours = typeof listed === "string" ? listed : (listed as unknown as { agents?: { id: string; metadata?: Record<string, unknown> }[] }).agents?.filter((x) => x.metadata?.["flow.id"] === "probe").map((x) => x.id);
  log("found by metadata after reload", ours);
  const a = p.agents.ref(id);
  const r = await a.waitForFinish(180_000);
  log("reattached finish", { status: r.status, tailOfMessage: r.lastMessage?.slice(-40) });
  log("archive", await a.archive());
}

export function startProbe(paseo: Paseo) {
  mkdirSync(PROBE_DIR, { recursive: true, mode: 0o700 });
  chmodSync(PROBE_DIR, 0o700);
  let busy = false;
  const run = async () => {
    const reqPath = `${PROBE_DIR}/request.json`;
    if (busy || !probeEnabled() || !existsSync(reqPath)) return;
    busy = true;
    const req = JSON.parse(readFileSync(reqPath, "utf8"));
    rmSync(reqPath);
    const out: { step: string; at: string; data?: unknown }[] = [];
    const log: Log = (step, data) => { out.push({ step, at: new Date().toISOString(), data }); writeFileSync(`${PROBE_DIR}/result-${req.kind}.json`, scrub(JSON.stringify(out, null, 1))); };
    const cwd = req.cwd ?? PROBE_DIR;
    try {
      if (req.kind === "discover") await discover(paseo, log);
      else if (req.kind === "claude") await claudeLifecycle(paseo, log, req.model, cwd);
      else if (req.kind === "codex") log("archive", await (await oneShot(paseo, log, req.model, cwd)).archive());
      else if (req.kind === "permission") await permission(paseo, log, req.model, cwd, req.modeId);
      else if (req.kind === "reconnect-start") await startForReconnect(paseo, log, req.model, cwd);
      else if (req.kind === "reattach") await reattach(paseo, log);
      else if (req.kind === "list") { const l = await paseo.agents.list(req.options); log("matches", l.entries.map((e) => (e as unknown as { agent?: { id: string; metadata?: Record<string, unknown> } }).agent).filter((x) => x?.metadata?.["flow.id"] === "probe").map((x) => x!.id)); }
      else if (req.kind === "usage") log("listUsage", await paseo.providers.listUsage().catch((e) => String(e)));
      else if (req.kind === "turn-events") log("agent.turn.after events", turnEvents);
      log("end", "ok");
    } catch (e) {
      log("error", e instanceof Error ? `${e.message}\n${e.stack}` : String(e));
    } finally {
      busy = false;
    }
  };
  const w = watch(PROBE_DIR, () => void run());
  const t = setInterval(() => void run(), 2000);
  return () => { w.close(); clearInterval(t); };
}
