// Profiles: validation at the RPC boundary, disable rules, template fallback, checkPlan refusal, and migration + replay.
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Flow, Profile } from "../shared/domain";
import { ProfileDraftSchema } from "../shared/domain";
import { checkDraft, disableRefusal, enableRefusal, type HostCatalog, latestProfiles, pickProfile } from "../shared/profiles";
import { ISOLATED_ACCESS, TEMPLATES, TemplateRefusal } from "../shared/templates";
import { checkPlan } from "./engine/plan";
import { briefFor } from "./engine/schedule";
import { plan, PROFILES, RESEARCH } from "./engine/fixtures";
import { start } from "./engine/world";
import { Store } from "./store";

const CATALOG: HostCatalog = { providers: [{ id: "claude", models: ["claude-haiku-5-5"] }, { id: "codex", models: ["gpt-6-luna"] }] };
const draft = (over: Record<string, unknown> = {}) => ({ id: "reviewer", name: "Reviewer", provider: "claude", role: "review", access: "reports", ...over });
const prof = (over: Partial<Profile>): Profile => ({ id: "builder", v: 1, provider: "claude", role: "implementation", access: "isolatedWorktree", ...over });

describe("validation at the boundary", () => {
  it("accepts a valid draft", () => {
    const r = checkDraft(draft({ model: "claude-haiku-5-5", instructions: "Keep diffs small." }), CATALOG, [], "add");
    expect(r).toMatchObject({ ok: true });
  });

  it("refuses a provider the host does not configure, and lists the choices", () => {
    const r = checkDraft(draft({ provider: "gemini" }), CATALOG, [], "add");
    expect(r).toEqual({ ok: false, errors: ['Provider "gemini" is not configured on this host. Choose one of: claude, codex.'] });
  });

  it("refuses a model the provider does not offer", () => {
    const r = checkDraft(draft({ provider: "codex", model: "gpt-9" }), CATALOG, [], "add");
    expect(r).toEqual({ ok: false, errors: ['Model "gpt-9" is not offered by codex. Choose one of: gpt-6-luna.'] });
  });

  it("an empty model means the provider default", () => {
    expect(checkDraft(draft({ model: "" }), CATALOG, [], "add").ok).toBe(true);
  });

  it("rejects an access value outside the enum, with the choices", () => {
    const r = ProfileDraftSchema.safeParse(draft({ access: "everything" }));
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toMatch(/Choose an access level: reports, webAndOwnReports, isolatedWorktree, disposableTestCopy/);
  });

  it("rejects a role outside the list", () => {
    expect(ProfileDraftSchema.safeParse(draft({ role: "wizard" })).success).toBe(false);
  });

  it("rejects an empty display name", () => {
    expect(ProfileDraftSchema.safeParse(draft({ name: "" })).success).toBe(false);
  });

  it("add refuses an id that exists, update refuses one that does not", () => {
    const existing = [prof({ id: "builder" })];
    expect(checkDraft(draft({ id: "builder" }), CATALOG, existing, "add")).toEqual({ ok: false, errors: ['Profile id "builder" already exists. Edit it instead; ids cannot change.'] });
    expect(checkDraft(draft({ id: "ghost" }), CATALOG, existing, "update")).toEqual({ ok: false, errors: ['Profile "ghost" does not exist. Add it first.'] });
  });
});

describe("disable and enable rules", () => {
  const flowWith = (state: Flow["state"], status: string, profile: string) =>
    ({ id: "f1", state, nodes: { B1: { spec: { id: "B1", kind: "seat", task: "t", needs: [], profile }, status } } }) as unknown as Flow;

  it("refuses to disable a profile that an unfinished seat of a running flow uses", () => {
    expect(disableRefusal("builder", [flowWith("running", "running", "builder")])).toMatch(/Flow f1 still has an open seat on builder. Wait for it to finish./);
    expect(disableRefusal("builder", [flowWith("paused", "ready", "builder")])).toMatch(/still has an open seat/);
  });

  it("allows disabling when the only users of the profile have finished", () => {
    expect(disableRefusal("builder", [flowWith("done", "done", "builder")])).toBeUndefined();
    expect(disableRefusal("builder", [flowWith("running", "done", "builder")])).toBeUndefined();
    expect(disableRefusal("buyer", [flowWith("running", "running", "builder")])).toBeUndefined();
  });

  it("refuses to enable a profile that is already enabled, and one whose provider left the host", () => {
    expect(enableRefusal(prof({}), CATALOG)).toBe('Profile "builder" is already enabled.');
    const gone = prof({ enabled: false, provider: "gemini" });
    expect(enableRefusal(gone, CATALOG)).toMatch(/Provider "gemini" is not configured on this host/);
  });
});

describe("template fallback and plan refusal", () => {
  const withDisabledBuilder: Profile[] = [
    ...PROFILES.filter((p) => p.id !== "builder"),
    prof({ id: "builder", enabled: false, v: 2 }),
    prof({ id: "builder", v: 1 }),
  ];

  it("the latest version decides whether a profile is enabled", () => {
    const latest = latestProfiles(withDisabledBuilder).find((p) => p.id === "builder")!;
    expect(latest.v).toBe(2);
    expect(latest.enabled).toBe(false);
  });

  it("an arena with a disabled default builder falls back to the first enabled profile with isolation, without repeating one", () => {
    const arena = TEMPLATES["arena@v1"]({ goal: "g", seed: "s", profiles: withDisabledBuilder });
    expect(arena.nodes.filter((n) => n.kind === "seat" && n.id !== "verify" && n.id !== "judge").map((n) => n.profile).sort()).toEqual(["challenger", "verifier"]);
    expect(arena.nodes.find((n) => n.id === "verify")!.profile).toBe("verifier");
  });

  it("a disabled default judge falls back to a profile without web access", () => {
    const noChallenger = PROFILES.map((p) => (p.id === "challenger" ? { ...p, enabled: false } : p));
    const judge = TEMPLATES["arena@v1"]({ goal: "g", seed: "s", profiles: noChallenger }).nodes.find((n) => n.id === "judge")!;
    expect(PROFILES.find((p) => p.id === judge.profile)!.access).not.toBe("webAndOwnReports");
  });

  it("refuses with an explanation when no enabled profile has the needed access", () => {
    const none = PROFILES.map((p) => ({ ...p, enabled: ISOLATED_ACCESS.includes(p.access) ? false : true }));
    expect(() => TEMPLATES["arena@v1"]({ goal: "g", seed: "s", profiles: none })).toThrow(TemplateRefusal);
    expect(() => TEMPLATES["arena@v1"]({ goal: "g", seed: "s", profiles: none })).toThrow(/No enabled profile with access isolatedWorktree or disposableTestCopy/);
  });

  it("pickProfile keeps the wanted profile when it is enabled and has the access", () => {
    expect(pickProfile(PROFILES, "verifier", ["disposableTestCopy"])).toEqual({ id: "verifier" });
  });

  it("checkPlan refuses a seat on a disabled profile", () => {
    const p = plan(RESEARCH);
    const disabled = PROFILES.map((x) => (x.id === "buyer" ? { ...x, enabled: false } : x));
    const r = checkPlan(p, disabled);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(" ")).toMatch(/Seat "B1" uses profile "buyer", which is disabled. Enable it or pick another profile./);
  });
});

describe("instructions", () => {
  it("a seat's pinned profile instructions reach its brief", async () => {
    const w = await start(RESEARCH);
    const f = w.store.state.flows["f1"];
    f.profiles["buyer@v1"].instructions = "Prefer primary sources.";
    expect(briefFor(f, "B1")).toMatch(/Profile instructions \(buyer@v1\): Prefer primary sources\./);
  });
});

describe("migration and replay", () => {
  it("a schema 3 database gains name and enabled on its profile rows, and old rows still load", () => {
    const dir = mkdtempSync(join(tmpdir(), "flows-mig-"));
    const path = join(dir, "flows.db");
    new Store(path).close();
    const db = new DatabaseSync(path);
    db.prepare("DELETE FROM profiles").run();
    db.prepare("INSERT INTO profiles (id, v, body) VALUES ('builder', 1, ?)").run(JSON.stringify({ id: "builder", v: 1, provider: "claude", role: "implementation", access: "isolatedWorktree" }));
    db.prepare("UPDATE meta SET v = '3' WHERE k = 'schema'").run();
    db.close();
    const s = new Store(path);
    expect(s.profiles()).toEqual([{ id: "builder", v: 1, provider: "claude", role: "implementation", access: "isolatedWorktree", name: "builder", enabled: true }]);
    s.close();
  });

  it("a flow created before profiles had names and enabled flags replays and keeps its pinned profiles enabled", async () => {
    const w = await start(RESEARCH);
    w.restart();
    const f = w.store.state.flows["f1"];
    expect(f).toBeDefined();
    expect(f.profiles["buyer@v1"]).toBeDefined();
    expect(f.profiles["buyer@v1"].enabled).toBeUndefined(); // absent means enabled
  });
});
