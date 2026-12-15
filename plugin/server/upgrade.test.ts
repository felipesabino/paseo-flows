// Step 6: a database from every committed schema version upgrades to HEAD and replays to the same state; a backup restores.
// Real copies: FLOWS_DB_COPIES=/tmp/a.db,/tmp/b.db npx vitest run server/upgrade.test.ts (never point it at ~/.paseo-flows).
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { TEMPLATES } from "../shared/templates";
import { start } from "./engine/world";
import { Store } from "./store";

// Frozen schema of each committed version: 3c5b294 shipped 2 migrations, c3d3e64 added tool_reports (3).
const SCHEMA_TABLES: Record<number, string[]> = { 1: ["events", "outbox", "rejections"], 2: ["drafts", "profiles"], 3: ["tool_reports"], 4: [] };
const HEAD_SCHEMA = 4;

/** Turns a HEAD database into the given older version: drops the later tables and sets meta.schema, as that commit wrote it. */
function downgrade(src: string, version: number) {
  const p = join(mkdtempSync(join(tmpdir(), `flows-v${version}-`)), "flows.db");
  copyFileSync(src, p);
  const db = new DatabaseSync(p);
  for (let v = version + 1; v <= HEAD_SCHEMA; v++) for (const t of SCHEMA_TABLES[v]) db.exec(`DROP TABLE ${t}`);
  db.prepare("UPDATE meta SET v = ? WHERE k = 'schema'").run(String(version));
  db.close();
  return p;
}
const schemaOf = (p: string) => { const db = new DatabaseSync(p); const v = (db.prepare("SELECT v FROM meta WHERE k = 'schema'").get() as { v: string }).v; db.close(); return Number(v); };
const stateOf = (p: string) => { const s = new Store(p); const r = { state: s.state, events: s.eventCount(), outbox: s.outbox("pending", "dispatching", "done", "uncertain", "dropped").length }; s.close(); return r; };

/** A HEAD database with an arena flow half way (candidates done, judge running) and a profile. */
async function fixtureDb() {
  const w = await start(TEMPLATES["arena@v1"]({ goal: "Fix sumFirst", seed: "draft-1" }));
  for (const id of ["A", "B"]) w.finish(id);
  await w.runner.drain();
  w.store.saveProfile({ id: "builder", provider: "claude", role: "implementation", access: "isolatedWorktree" });
  const p = (w.store as unknown as { db: DatabaseSync }).db.location()!;
  w.store.close();
  return p;
}

function proveUpgrades(src: string) {
  const want = stateOf(src);
  for (const v of [1, 2]) {
    const old = downgrade(src, v);
    expect(schemaOf(old)).toBe(v);
    expect(stateOf(old)).toEqual(want);
    expect(schemaOf(old)).toBe(HEAD_SCHEMA);
  }
}

describe("upgrade from every committed schema", () => {
  it("schema 1 and 2 databases migrate to 3 and replay to the same flows", async () => {
    const src = await fixtureDb();
    proveUpgrades(src);
    const v1 = downgrade(src, 1);
    const s = new Store(v1);
    expect(s.profiles()).toEqual([]); // drafts and profiles did not exist in schema 1; the runtime seeds profiles again
    s.close();
    const v2 = downgrade(src, 2);
    const s2 = new Store(v2);
    expect(s2.profiles().map((p) => `${p.id}@v${p.v}`)).toEqual(["builder@v1"]);
    s2.close();
  });

  it("a sqlite3 .backup restores over a newer database to exactly the backed-up state", async () => {
    const src = await fixtureDb();
    const backup = join(mkdtempSync(join(tmpdir(), "flows-backup-")), "b.db");
    execFileSync("sqlite3", [src, `.backup ${backup}`]);
    const before = stateOf(backup);
    const s = new Store(src); // newer work after the backup
    s.append({ type: "flow.cancelled", key: "after-backup", flowId: "f1", at: s.state.now + 1 });
    s.close();
    expect(stateOf(src).state.flows.f1.state).toBe("cancelled");
    execFileSync("sqlite3", [src, `.restore ${backup}`]);
    expect(execFileSync("sqlite3", [src, "PRAGMA integrity_check"]).toString().trim()).toBe("ok");
    expect(stateOf(src)).toEqual(before);
  });
});

const copies = process.env.FLOWS_DB_COPIES?.split(",").filter(Boolean) ?? [];
describe.skipIf(!copies.length)("real database copies", () => {
  for (const c of copies) it(`${c} upgrades from schema 1 and 2 and replays identically`, () => proveUpgrades(c));
});
