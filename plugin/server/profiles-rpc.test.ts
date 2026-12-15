// The verifier's acceptance probes for the Profiles change, through the RPC handlers. Each block names the point it checks.
import { copyFileSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TemplateRefusal, TEMPLATES } from "../shared/templates";
import { FlowsRuntime } from "./runtime";
import { PROFILES, RESEARCH } from "./engine/fixtures";
import { start } from "./engine/world";
import { Store } from "./store";

const fresh = () => { const dir = mkdtempSync(join(tmpdir(), "flows-verify-")); writeFileSync(join(dir, "dry-run"), ""); return new FlowsRuntime(dir); };
const base = { id: "reviewer", name: "Reviewer", provider: "claude", role: "review", access: "reports" };

describe("[pickers/validation] RPC rejects unknown values", () => {
  it("unknown provider, model, access, role", async () => {
    const rt = fresh();
    const out = {
      provider: await rt.saveProfile({ ...base, provider: "gemini" }, "add"),
      model: await rt.saveProfile({ ...base, provider: "codex", model: "gpt-9" }, "add"),
      access: await rt.saveProfile({ ...base, access: "everything" }, "add"),
      role: await rt.saveProfile({ ...base, role: "wizard" }, "add"),
    };
    console.log("PROBE validation", JSON.stringify(out));
    expect(out.provider.rejected).toMatch(/not configured on this host/);
    expect(out.model.rejected).toMatch(/not offered by codex/);
    expect(out.access.rejected).toMatch(/Choose an access level/);
    expect(out.role.rejected).toMatch(/Choose a role/);
  });
});

describe("[id/name] id immutable, display name editable", () => {
  it("renamed id refused; name edit makes a new version with the same id", async () => {
    const rt = fresh();
    await rt.saveProfile(base, "add");
    const renamedId = await rt.saveProfile({ ...base, id: "reviewer-2" }, "update");
    const nameEdit = await rt.saveProfile({ ...base, name: "Code Reviewer" }, "update");
    const versions = rt.store.profiles().filter((p) => p.id === "reviewer").map((p) => [p.v, p.name]);
    console.log("PROBE id-name", JSON.stringify({ renamedId, versions }));
    expect(renamedId.rejected).toMatch(/does not exist/);
    expect(nameEdit.profile).toMatchObject({ id: "reviewer", v: 2, name: "Code Reviewer" });
    expect(versions).toEqual([[1, "Reviewer"], [2, "Code Reviewer"]]);
  });
});

describe("[prompts] instructions edit creates a new version", () => {
  it("instructions save is v2; an empty name is refused", async () => {
    const rt = fresh();
    await rt.saveProfile(base, "add");
    const ins = await rt.saveProfile({ ...base, instructions: "Keep diffs small." }, "update");
    const emptyName = await rt.saveProfile({ ...base, name: "" }, "update");
    console.log("PROBE prompts", JSON.stringify({ ins: ins.profile, emptyName }));
    expect(ins.profile).toMatchObject({ v: 2, instructions: "Keep diffs small." });
    expect(emptyName.rejected).toMatch(/Give the profile a name/);
  });
});

describe("[add/disable/enable]", () => {
  it("add, duplicate add, disable, double disable, save while disabled, enable, double enable, unknown id", async () => {
    const rt = fresh();
    const add = await rt.saveProfile(base, "add");
    const dup = await rt.saveProfile(base, "add");
    const dis = await rt.setProfileEnabled("reviewer", false);
    const dis2 = await rt.setProfileEnabled("reviewer", false);
    const saveOff = await rt.saveProfile({ ...base, name: "R" }, "update");
    const en = await rt.setProfileEnabled("reviewer", true);
    const en2 = await rt.setProfileEnabled("reviewer", true);
    const none = await rt.setProfileEnabled("nope", true);
    console.log("PROBE add-disable-enable", JSON.stringify({ add: add.profile, dup, dis: dis.profile, dis2, saveOff: saveOff.profile, en: en.profile, en2, none }));
    expect(add.profile).toMatchObject({ v: 1, enabled: true });
    expect(dup.rejected).toMatch(/already exists/);
    expect(dis.profile).toMatchObject({ v: 2, enabled: false });
    expect(dis2.rejected).toMatch(/already disabled/);
    expect(saveOff.profile).toMatchObject({ v: 3, enabled: false });
    expect(en.profile).toMatchObject({ v: 4, enabled: true });
    expect(en2.rejected).toMatch(/already enabled/);
    expect(none.rejected).toMatch(/does not exist/);
  });
});

describe("[running flow pin] disable refused while a running flow has an open seat", () => {
  it("B1 buyer running -> refused", async () => {
    const rt = fresh();
    const w = await start(RESEARCH);
    const f = w.store.state.flows["f1"];
    rt.store.state.flows["f1"] = f;
    const r = await rt.setProfileEnabled("buyer", false);
    console.log("PROBE pin-open-seat", JSON.stringify({ state: f.state, buyer: f.nodes.B1.status, r }));
    expect(r.rejected).toMatch(/still has an open seat on buyer/);
  });
  it("B2 analyst marked done in a running flow -> code allows (deviation check)", async () => {
    const rt = fresh();
    const w = await start(RESEARCH);
    const f = w.store.state.flows["f1"];
    f.nodes.B2.status = "done";
    rt.store.state.flows["f1"] = f;
    const pinned = Object.keys(f.profiles);
    const r = await rt.setProfileEnabled("analyst", false);
    console.log("PROBE pin-done-seat", JSON.stringify({ state: f.state, flowPins: pinned, B2: f.nodes.B2.status, r }));
    expect(f.state).toBe("running");
    expect(pinned).toContain("analyst@v1");
    expect(r.profile).toMatchObject({ id: "analyst", enabled: false });
  });
});

describe("[templates] every template, each default profile disabled in turn", () => {
  for (const key of Object.keys(TEMPLATES)) {
    it(`${key}: fallback or TemplateRefusal with a message`, () => {
      const all = PROFILES.map((p) => ({ ...p, enabled: true }));
      const baseline = TEMPLATES[key]({ goal: "g", seed: "s", profiles: all });
      const used = [...new Set(baseline.nodes.map((n) => n.profile).filter((x): x is string => !!x))];
      const rows: unknown[] = [];
      for (const p of used) {
        const profiles = all.map((x) => (x.id === p ? { ...x, enabled: false } : x));
        try {
          const plan = TEMPLATES[key]({ goal: "g", seed: "s", profiles });
          const profilesUsed = plan.nodes.map((n) => n.profile).filter(Boolean);
          rows.push({ disabled: p, result: "fallback", profilesUsed: [...new Set(profilesUsed)] });
          expect(profilesUsed).not.toContain(p);
        } catch (e) {
          rows.push({ disabled: p, result: "refused", error: String((e as Error).message) });
          expect(e).toBeInstanceOf(TemplateRefusal);
          expect(String((e as Error).message)).toMatch(/No enabled profile/);
        }
      }
      console.log("PROBE templates", key, JSON.stringify({ defaults: used, rows }));
      expect(used.length).toBeGreaterThan(0);
    });
  }
});

// A real schema-3 database copy; skipped where none exists (CI, other machines).
const PROBE_DB = process.env.PROBE_DB ?? "/tmp/flows-step6/live-head.db";
describe("[migration] real schema-3 copy: before/after counts", () => {
  it.skipIf(!existsSync(PROBE_DB))("opening the copy runs migration 4 and keeps every event", () => {
    const src = PROBE_DB;
    const p = join(mkdtempSync(join(tmpdir(), "flows-probe-")), "probe.db");
    copyFileSync(src, p);
    const raw = (sql: string) => { const d = new DatabaseSync(p); try { return d.prepare(sql).all() as Record<string, unknown>[]; } finally { d.close(); } };
    const digest = (table: string) => createHash("sha256").update(JSON.stringify(raw(`SELECT * FROM ${table} ORDER BY rowid`))).digest("hex").slice(0, 16);
    const before = { schema: raw("SELECT v FROM meta WHERE k='schema'")[0].v, events: raw("SELECT count(*) AS n FROM events")[0].n, eventsSha: digest("events"), profiles: raw("SELECT id, v, body FROM profiles ORDER BY id, v") };
    const s = new Store(p);
    const flows = Object.keys(s.state.flows).length;
    s.close();
    const after = { schema: raw("SELECT v FROM meta WHERE k='schema'")[0].v, events: raw("SELECT count(*) AS n FROM events")[0].n, eventsSha: digest("events"), profiles: raw("SELECT id, v, body FROM profiles ORDER BY id, v") };
    const summary = { before: { schema: before.schema, events: before.events, eventsSha: before.eventsSha, profileRows: before.profiles.length }, after: { schema: after.schema, events: after.events, eventsSha: after.eventsSha, profileRows: after.profiles.length, flowsReplayed: flows, profilesNamed: after.profiles.map((r) => JSON.parse(String(r.body)).name ?? null) } };
    console.log("PROBE migration", JSON.stringify(summary));
    console.log("PROBE migration profile bodies before", JSON.stringify(before.profiles));
    console.log("PROBE migration profile bodies after", JSON.stringify(after.profiles));
    expect(after.events).toBe(before.events);
    expect(after.eventsSha).toBe(before.eventsSha);
  });
});

describe("[seed] a seed id missing from an existing store is added at start", () => {
  it("adds designer to a store that predates it, and keeps edited seeds", () => {
    const dir = mkdtempSync(join(tmpdir(), "flows-seed-"));
    writeFileSync(join(dir, "dry-run"), "");
    const s = new Store(join(dir, "flows-dry.db"));
    s.saveProfile({ id: "builder", name: "Mine", provider: "codex", role: "implementation", access: "isolatedWorktree" });
    s.close();
    const rt = new FlowsRuntime(dir);
    const ids = rt.store.profiles().map((p) => `${p.id}@v${p.v}`);
    expect(ids).toContain("designer@v1");
    expect(ids.filter((x) => x.startsWith("builder@"))).toEqual(["builder@v1"]);
  });
});
