// Step 5 LIVE check: Arena then Interrogate with per-seat worktrees, in the scratch repo /tmp/flows-step5-scratch.
// Stages run one at a time: node tests/plugin-step5-live.cjs <profiles|plan|arena|interrogate|status|allow|pick|merge>
// Needs the test-only proxy and app server (docs/progress.md), ~/.paseo-flows/dry-run absent, ORIGIN_AGENT and SERVER_ID.
// Env: GOAL (plan), FLOW (flow id), SEAT (allow), PICK (pick), WINNER and LOSER (merge), SHOT (status).
// Results merge into prototypes/screenshots/step5-live-results.json.
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const APP = "http://localhost:8799";
const STATE = process.env.PASEO_STATE || "/tmp/pwtest/paseo-state.json";
const OUT = path.join(__dirname, "../prototypes/screenshots");
const RESULTS = `${OUT}/step5-live-results.json`;
// 5 Haiku (origin, candidate, judge, reviewer, reproducer) and 3 Codex (candidate, verifier, reviewer).
const PROFILES = { builder: ["claude", "claude-haiku-5-5"], lead: ["claude", "claude-haiku-5-5"], verifier: ["claude", "claude-haiku-5-5"], challenger: ["codex", "gpt-6-luna"] };
const stage = process.argv[2];

const results = fs.existsSync(RESULTS) ? JSON.parse(fs.readFileSync(RESULTS, "utf8")) : [];
const record = (r) => { const i = results.findIndex((x) => x.name === r.name); i >= 0 ? (results[i] = r) : results.push(r); };
let page;
const check = async (name, fn) => {
  try { const message = await fn(); record({ name, status: "passed", ...(message ? { message: String(message).slice(0, 600) } : {}) }); console.log("PASS", name, message ?? ""); }
  catch (e) { record({ name, status: "failed", message: String(e.message || e).slice(0, 600) }); console.log("FAIL", name, e.message); await page?.screenshot({ path: "/tmp/pwtest/step5-live-fail.png", fullPage: true }).catch(() => {}); }
};
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };

(async () => {
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1440, height: 1000 }, storageState: STATE })).newPage();
  page = p;
  const id = (t) => p.locator(`[data-testid="${t}"]`);
  const shot = (n) => p.screenshot({ path: `${OUT}/step5-live-${n}.png`, fullPage: true });
  const step = (n) => id(`step-${n}`).first();
  const openFlows = async () => {
    await p.goto(APP, { waitUntil: "networkidle" });
    await p.waitForTimeout(3000);
    await p.getByLabel("Flows", { exact: true }).first().click();
    await id("tab-flow").waitFor({ timeout: 15000 });
    ok(!(await p.getByText("Dry run: no agent is created.").count()), "the plugin is still in dry run");
  };
  const pickFlow = async () => {
    const f = process.env.FLOW;
    await p.waitForTimeout(1000);
    if (await id(`pick-${f}`).count()) await id(`pick-${f}`).click();
    else { await p.getByRole("button", { name: /^Finished \(/ }).click(); await p.getByRole("radio", { name: new RegExp(`^${f} `) }).click(); }
    return f;
  };
  const seatProfiles = async () => p.locator('[data-testid^="plan-seat-"]').evaluateAll((es) => es.map((e) => `${e.getAttribute("data-testid").slice(10)}=${e.querySelector('[role="radio"][aria-checked="true"]')?.getAttribute("aria-label")?.split(" profile ")[1]}`));
  const preview = async (template, profiles, expect) => {
    await openFlows();
    await p.locator('[data-testid^="pick-draft-"]').first().click();
    await id("plan-preview").waitFor({ timeout: 15000 });
    await id(`template-${template}`).click();
    for (const [seat, prof] of Object.entries(profiles)) await p.getByLabel(`${seat} profile ${prof}`).click();
    const map = await seatProfiles();
    ok(JSON.stringify([...map].sort()) === JSON.stringify([...expect].sort()), `seat profiles ${map}`);
    const check = (await id("plan-check").innerText()).replace(/\s+/g, " ");
    ok(!/Refused:/.test(check), check);
    await shot(`${template}-plan`);
    const tasks = template === "arena" ? await Promise.all(["A", "B"].map((s) => id(`plan-seat-${s}`).getByLabel(`Task for ${s}`).inputValue())) : [];
    ok(tasks[0] === tasks[1], "candidate tasks differ");
    await p.getByRole("button", { name: "Launch", exact: true }).click();
    await p.waitForTimeout(3000);
    const fid = await p.locator('[data-testid^="pick-flow-"][aria-checked="true"]').first().getAttribute("data-testid").catch(() => null);
    return `${fid?.slice(5)} · ${map.join(", ")} · ${check.slice(0, 200)}`;
  };
  try {
    if (stage === "profiles") {
      await openFlows();
      await check("L0. builder, lead, verifier on Claude Haiku; challenger on the smallest Codex", async () => {
        await id("tab-profiles").click();
        for (const [pid, [prov, model]] of Object.entries(PROFILES)) {
          const card = id(`profile-${pid}`);
          const v = Number((await card.innerText()).match(new RegExp(`${pid} · v(\\d+)`))[1]);
          await card.getByLabel(`Edit profile ${pid}`).click();
          await card.getByLabel("Provider").fill(prov);
          await card.getByLabel("Model (optional)").fill(model);
          await card.getByRole("button", { name: `Save as v${v + 1}` }).click();
          await card.getByText(`${pid} · v${v + 1}`).waitFor({ timeout: 10000 });
        }
        return JSON.stringify(PROFILES);
      });
    }
    if (stage === "plan") {
      await check(`L1. /flow in the origin chat proposes a plan (${process.env.NAME || "arena"})`, async () => {
        await p.goto(`${APP}/h/${process.env.SERVER_ID}/agent/${process.env.ORIGIN_AGENT}`, { waitUntil: "networkidle" });
        await p.waitForTimeout(3000);
        const box = p.getByPlaceholder(/Message the agent/).first();
        await box.click();
        await box.fill(`/flow ${process.env.GOAL}`);
        await p.waitForTimeout(800);
        await box.press("Enter");
        await p.waitForTimeout(1500);
        if (!/surface\/flows/.test(p.url())) await box.press("Enter").catch(() => {});
        await p.waitForURL(/surface\/flows/, { timeout: 20000 });
        await id("plan-preview").waitFor({ timeout: 300000 });
        return (await id("plan-preview").innerText()).replace(/\s+/g, " ").slice(0, 200);
      });
    }
    if (stage === "arena") {
      await check("L2. Arena preview: candidates on builder (Haiku) and challenger (Codex), judge on lead, verifier on challenger; identical tasks; launch", () =>
        preview("arena", { judge: "lead", verify: "challenger" }, ["A=builder", "B=challenger", "judge=lead", "verify=challenger"]).catch(async (e) => {
          // the blind order may put challenger on A
          if (!/seat profiles/.test(e.message)) throw e;
          return preview("arena", { judge: "lead", verify: "challenger" }, ["A=challenger", "B=builder", "judge=lead", "verify=challenger"]);
        }));
    }
    if (stage === "interrogate") {
      await check("L6. Interrogate preview: R1 on challenger (Codex), R2 and the reproducer on verifier (Haiku); launch", () =>
        preview("interrogate", { R1: "challenger", R2: "verifier", repro: "verifier" }, ["R1=challenger", "R2=verifier", "repro=verifier"]));
    }
    if (stage === "status") {
      await openFlows();
      const fid = await pickFlow();
      const labels = await p.locator('[data-testid^="step-"]').evaluateAll((es) => es.map((e) => e.getAttribute("aria-label")));
      console.log(fid, labels);
      for (const s of (process.env.INSPECT || "").split(",").filter(Boolean)) { await step(s).click(); console.log(s, (await id("inspector").innerText()).replace(/\s+/g, " ").slice(0, 900)); }
      for (const panel of ["arena-panel", "interrogate-panel"]) if (await id(panel).count()) console.log(panel, (await id(panel).innerText()).replace(/\s+/g, " ").slice(0, 1500));
      if (process.env.SHOT) await shot(process.env.SHOT);
    }
    if (stage === "allow") {
      await openFlows();
      const fid = await pickFlow();
      await check(`L3. ${process.env.SEAT}: allow a permission in the Flows Inbox`, async () => {
        await id("tab-inbox").click();
        const card = p.locator(`[data-testid^="inbox-${fid}-${process.env.SEAT}-p"]`).first();
        await card.waitFor({ timeout: 15000 });
        const text = (await card.innerText()).replace(/\s+/g, " ").slice(0, 300);
        await card.getByRole("button", { name: process.env.DENY ? "Deny" : "Allow" }).click();
        await card.waitFor({ state: "detached", timeout: 20000 });
        return text;
      });
    }
    if (stage === "pick") {
      await openFlows();
      const fid = await pickFlow();
      await check(`L4. Blind until the pick: comparison and Inbox show labels only; pick ${process.env.PICK} in the Inbox`, async () => {
        const before = (await id("arena-panel").innerText()).replace(/\s+/g, " ");
        ok(!/builder|challenger|claude|codex|haiku|gpt/i.test(before.split("Judge")[0]), `comparison leaks a profile: ${before.slice(0, 300)}`);
        await shot("arena-compare");
        await id("tab-inbox").click();
        const card = p.locator(`[data-testid^="inbox-${fid}-pick-q"]`).first();
        await card.getByText("Selection: Pick the winning candidate, or no winner").waitFor({ timeout: 10000 });
        ok(!/builder|challenger|claude|codex|haiku|gpt/i.test(await card.innerText()), "the selection card leaks a profile");
        await shot("arena-inbox");
        await card.getByText(`Candidate ${process.env.PICK}`, { exact: true }).click();
        await card.getByRole("button", { name: `Pick ${process.env.PICK}` }).click();
        await card.waitFor({ state: "detached", timeout: 10000 });
        await id("tab-flow").click();
        const after = await id(`arena-cand-${process.env.PICK}`).innerText();
        return `${before.slice(0, 250)} … after: ${after.split("\n")[0]}`;
      });
    }
    if (stage === "merge") {
      await openFlows();
      await pickFlow();
      await check(`L5. Merge preview holds only the winner${process.env.LOSER ? ` (no ${process.env.LOSER})` : ""}; sent once`, async () => {
        await id("review-merge").click();
        await id("merge-panel").waitFor({ timeout: 20000 });
        const text = (await id("merge-panel").innerText()).replace(/\s+/g, " ");
        if (process.env.LOSER) ok(!new RegExp(`(^| )${process.env.LOSER} · r\\d`).test(text), `the loser is in the merge: ${text.slice(0, 300)}`);
        if (process.env.WINNER) ok(new RegExp(`(^| )${process.env.WINNER} · r\\d`).test(text), "the winner is missing from the merge");
        await shot(`merge-${process.env.FLOW}`);
        await p.getByRole("button", { name: "Send merge" }).click();
        await id("merge-receipt").waitFor({ timeout: 60000 });
        return `${text.slice(0, 300)} … ${(await id("merge-receipt").innerText()).replace(/\s+/g, " ")}`;
      });
    }
  } finally {
    fs.writeFileSync(RESULTS, JSON.stringify(results, null, 1));
    await b.close();
  }
})();
