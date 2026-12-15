// Durable event log + command outbox on node:sqlite. State is a projection rebuilt by replay.
import { DatabaseSync } from "node:sqlite";
import type { Command, EngineEvent, EngineState, Origin, Plan, Profile } from "../shared/domain";
import { emptyState, reduce } from "./engine/reduce";
import type { Report } from "../shared/report";

export type OutboxStatus = "pending" | "dispatching" | "done" | "uncertain" | "dropped";
export type OutboxRow = { opKey: string; status: OutboxStatus; cmd: Command; tries: number };
export type AppendResult = { applied: boolean; duplicate?: boolean; rejected?: string; commands: Command[] };

const MIGRATIONS = [
  `CREATE TABLE events (seq INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, flow_id TEXT NOT NULL, type TEXT NOT NULL, body TEXT NOT NULL);
   CREATE TABLE outbox (op_key TEXT PRIMARY KEY, flow_id TEXT NOT NULL, status TEXT NOT NULL, cmd TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL);
   CREATE TABLE rejections (key TEXT PRIMARY KEY, reason TEXT NOT NULL);`,
  `CREATE TABLE drafts (id TEXT PRIMARY KEY, origin TEXT NOT NULL, goal TEXT NOT NULL, status TEXT NOT NULL, plan TEXT, error TEXT, created REAL NOT NULL);
   CREATE TABLE profiles (id TEXT NOT NULL, v INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (id, v));`,
  `CREATE TABLE tool_reports (agent_id TEXT PRIMARY KEY, turn_id TEXT NOT NULL, body TEXT NOT NULL);`,
  // Data only: profile rows gain an explicit name (the id) and enabled flag. Events are never rewritten; absent fields still mean the same.
  `UPDATE profiles SET body = json_set(body, '$.name', json_extract(body, '$.id'), '$.enabled', json('true')) WHERE json_extract(body, '$.name') IS NULL;`,
];

/** A plan the origin chat was asked for, then proposed. Launching it creates a flow. */
export type Draft = { id: string; origin: Origin; goal: string; status: "requested" | "proposed" | "invalid" | "launched"; plan?: Plan; error?: string; created: number };

export class Store {
  private db: DatabaseSync;
  state: EngineState = emptyState();

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);");
    this.migrate();
    for (const row of this.db.prepare("SELECT body FROM events ORDER BY seq").all() as { body: string }[]) {
      this.state = reduce(this.state, JSON.parse(row.body)).state; // outbox rows already exist; replay emits nothing
    }
    const now = Number((this.db.prepare("SELECT v FROM meta WHERE k = 'now'").get() as { v: string } | undefined)?.v ?? 0);
    this.state.now = Math.max(this.state.now, now);
  }

  private migrate() {
    const cur = Number((this.db.prepare("SELECT v FROM meta WHERE k = 'schema'").get() as { v: string } | undefined)?.v ?? 0);
    for (let i = cur; i < MIGRATIONS.length; i++) {
      this.tx(() => {
        this.db.exec(MIGRATIONS[i]);
        this.db.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('schema', ?)").run(String(i + 1));
      });
    }
  }

  private tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const r = fn();
      this.db.exec("COMMIT");
      return r;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  /** Deduplicate, reduce, log and enqueue in one transaction. `done` marks an outbox row finished in the same transaction. */
  append(ev: EngineEvent, done?: { opKey: string; status: OutboxStatus }): AppendResult {
    return this.tx(() => {
      if (done) this.db.prepare("UPDATE outbox SET status = ? WHERE op_key = ?").run(done.status, done.opKey);
      if (this.db.prepare("SELECT 1 FROM events WHERE key = ?").get(ev.key)) return { applied: false, duplicate: true, commands: [] };
      const r = reduce(this.state, ev);
      if (ev.type === "clock.tick" && !r.commands.length) {
        // A quiet tick changes only the clock: keep it in meta, not in the event log.
        this.db.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('now', ?)").run(String(r.state.now));
        this.state = r.state;
        return { applied: true, commands: [] };
      }
      if (r.rejected) {
        this.db.prepare("INSERT OR REPLACE INTO rejections (key, reason) VALUES (?, ?)").run(ev.key, r.rejected);
        return { applied: false, rejected: r.rejected, commands: [] };
      }
      const seq = Number(this.db.prepare("INSERT INTO events (key, flow_id, type, body) VALUES (?, ?, ?, ?)").run(ev.key, ev.flowId, ev.type, JSON.stringify(ev)).lastInsertRowid);
      const fresh: Command[] = [];
      for (const c of r.commands) {
        const ins = this.db.prepare("INSERT OR IGNORE INTO outbox (op_key, flow_id, status, cmd, seq) VALUES (?, ?, 'pending', ?, ?)").run(c.opKey, c.flowId, JSON.stringify(c), seq);
        if (ins.changes) fresh.push(c);
      }
      this.state = r.state;
      return { applied: true, commands: fresh };
    });
  }

  outbox(...statuses: OutboxStatus[]): OutboxRow[] {
    const rows = this.db.prepare(`SELECT op_key, status, cmd, tries FROM outbox WHERE status IN (${statuses.map(() => "?").join(",")}) ORDER BY seq, op_key`).all(...statuses) as { op_key: string; status: OutboxStatus; cmd: string; tries: number }[];
    return rows.map((r) => ({ opKey: r.op_key, status: r.status, cmd: JSON.parse(r.cmd), tries: r.tries }));
  }

  /** Claims a pending row for this process. False if another drain already took it. */
  claim(opKey: string): boolean {
    return Number(this.db.prepare("UPDATE outbox SET status = 'dispatching', tries = tries + 1 WHERE op_key = ? AND status = 'pending'").run(opKey).changes) === 1;
  }

  mark(opKey: string, status: OutboxStatus) {
    this.db.prepare("UPDATE outbox SET status = ? WHERE op_key = ?").run(status, opKey);
  }

  tries(opKey: string): number {
    return Number((this.db.prepare("SELECT tries FROM outbox WHERE op_key = ?").get(opKey) as { tries: number } | undefined)?.tries ?? 0);
  }

  saveDraft(d: Draft) {
    this.db.prepare("INSERT OR REPLACE INTO drafts (id, origin, goal, status, plan, error, created) VALUES (?, ?, ?, ?, ?, ?, ?)").run(d.id, JSON.stringify(d.origin), d.goal, d.status, d.plan ? JSON.stringify(d.plan) : null, d.error ?? null, d.created);
  }

  deleteDraft(id: string) {
    this.db.prepare("DELETE FROM drafts WHERE id = ?").run(id);
  }

  drafts(): Draft[] {
    const rows = this.db.prepare("SELECT * FROM drafts ORDER BY created DESC").all() as Record<string, string | number | null>[];
    return rows.map((r) => ({ id: String(r.id), origin: JSON.parse(String(r.origin)), goal: String(r.goal), status: r.status as Draft["status"], plan: r.plan ? JSON.parse(String(r.plan)) : undefined, error: r.error ? String(r.error) : undefined, created: Number(r.created) }));
  }

  /** Saving a profile always creates a new version; running flows keep the version they pinned. */
  saveProfile(p: Omit<Profile, "v">): Profile {
    const v = Number((this.db.prepare("SELECT MAX(v) AS v FROM profiles WHERE id = ?").get(p.id) as { v: number | null }).v ?? 0) + 1;
    const full = { ...p, v };
    this.db.prepare("INSERT INTO profiles (id, v, body) VALUES (?, ?, ?)").run(p.id, v, JSON.stringify(full));
    return full;
  }

  profiles(): Profile[] {
    return (this.db.prepare("SELECT body FROM profiles ORDER BY id, v").all() as { body: string }[]).map((r) => JSON.parse(r.body));
  }

  /** The flow_report tool's report for this agent's turn. A repeated call replaces it; one row per agent. */
  saveToolReport(agentId: string, turnId: string, report: Report) {
    this.db.prepare("INSERT OR REPLACE INTO tool_reports (agent_id, turn_id, body) VALUES (?, ?, ?)").run(agentId, turnId, JSON.stringify(report));
  }

  /** Removes the agent's stored report and returns it if it belongs to `turnId`. */
  takeToolReport(agentId: string, turnId: string): Report | undefined {
    const row = this.db.prepare("DELETE FROM tool_reports WHERE agent_id = ? RETURNING turn_id, body").get(agentId) as { turn_id: string; body: string } | undefined;
    return row?.turn_id === turnId ? JSON.parse(row.body) : undefined;
  }

  eventCount(): number {
    return Number((this.db.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n);
  }

  close() {
    this.db.close();
  }
}
