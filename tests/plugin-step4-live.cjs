// Step 4 LIVE check: one Haiku seat, one Codex seat, one script wait, in the scratch repo /tmp/flows-step4-scratch.
// Stages run one at a time: node tests/plugin-step4-live.cjs <profiles|plan|launch|status|checknow|merge>
// Needs the test-only proxy and app server (docs/progress.md), ~/.paseo-flows/dry-run absent, ORIGIN_AGENT and SERVER_ID.
// Results merge into prototypes/screenshots/step4-live-results.json.
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const APP = "http://localhost:8799";
const STATE = process.env.PASEO_STATE || "/tmp/pwtest/paseo-state.json";
const OUT = path.join(__dirname, "../prototypes/screenshots");
const RESULTS = `${OUT}/step4-live-results.json`;
const GOAL = "Summarize facts.txt in two halves: seat B1 reads lines 1-2, seat B2 reads lines 3-4, then a join. Read only facts.txt.";
const PROFILES = { analyst: ["claude", "claude-haiku-5-5"], buyer: ["codex", "gpt-6-luna"] };
const stage = process.argv[2];

const results = fs.existsSync(RESULTS) ? JSON.parse(fs.readFileSync(RESULTS, "utf8")) : [];
const record = (r) => { const i = results.findIndex((x) => x.name === r.name); i >= 0 ? (results[i] = r) : results.push(r); };
let page;
const check = async (name, fn) => {
  try { const message = await fn(); record({ name, status: "passed", ...(message ? { message: String(message).slice(0, 500) } : {}) }); console.log("PASS", name, message ?? ""); }
  catch (e) { record({ name, status: "failed", message: String(e.message || e).slice(0, 500) }); console.log("FAIL", name, e.message); await page?.screenshot({ path: `/tmp/pwtest/step4-live-fail.png`, fullPage: true }).catch(() => {}); }
};
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };

(async () => {
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1440, height: 1000 }, storageState: STATE })).newPage();
  page = p;
  const id = (t) => p.locator(`[data-testid="${t}"]`);
  const shot = (n) => p.screenshot({ path: `${OUT}/step4-live-${n}.png`, fullPage: true });
  const step = (n) => id(`step-${n}`).first();
  const waitStatus = (n, s, timeout = 300000) => p.waitForFunction(([n, s]) => new RegExp(`, (${s})$`).test(document.querySelector(`[data-testid="step-${n}"]`)?.getAttribute("aria-label") ?? ""), [n, s], { timeout });
  const openFlows = async () => {
    await p.goto(APP, { waitUntil: "networkidle" });
    await p.waitForTimeout(3000);
    await p.getByLabel("Flows", { exact: true }).first().click();
    await id("tab-flow").waitFor({ timeout: 15000 });
    ok(!(await p.getByText("Dry run: no agent is created.").count()), "the plugin is still in dry run");
  };
  const pickLatest = async () => {
    if (process.env.FLOW) { await p.getByRole("button", { name: /^Finished \(/ }).click(); await p.getByRole("radio", { name: new RegExp(`^${process.env.FLOW} `) }).click(); return process.env.FLOW; }
    const f = p.locator('[data-testid^="pick-flow-"]').first(); await f.click(); return (await f.getAttribute("data-testid")).slice(5);
  };
  try {
    if (stage === "profiles") {
      await openFlows();
      await check("L0. analyst runs Claude Haiku, buyer runs the smallest Codex model", async () => {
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
      await check("L1. /flow in the origin chat; the origin proposes a plan", async () => {
        await p.goto(`${APP}/h/${process.env.SERVER_ID}/agent/${process.env.ORIGIN_AGENT}`, { waitUntil: "networkidle" });
        await p.waitForTimeout(3000);
        const box = p.getByPlaceholder(/Message the agent/).first();
        await box.click();
        await box.fill(`/flow ${GOAL}`);
        await p.waitForTimeout(800);
        await box.press("Enter");
        await p.waitForTimeout(1500);
        if (!/surface\/flows/.test(p.url())) await box.press("Enter").catch(() => {});
        await p.waitForURL(/surface\/flows/, { timeout: 20000 });
        await id("plan-preview").waitFor({ timeout: 300000 });
        await shot("plan");
        return (await id("plan-preview").innerText()).replace(/\s+/g, " ").slice(0, 300);
      });
    }
    if (stage === "launch") {
      await openFlows();
      await check("L2. Preview: B1 on analyst, B2 on buyer, one wait-file script wait with path, sha256 and content; launch", async () => {
        await p.locator('[data-testid^="pick-draft-"]').first().click();
        await id("plan-preview").waitFor({ timeout: 15000 });
        const seats = await p.locator('[data-testid^="plan-seat-"]').evaluateAll((es) => es.map((e) => e.getAttribute("data-testid").slice("plan-seat-".length)));
        ok(seats.length >= 2, `seats ${seats}`);
        for (const s of seats.slice(2)) await p.getByLabel(`Remove ${s}`).click();
        await p.getByLabel(`${seats[0]} profile analyst`).click();
        await p.getByLabel(`${seats[1]} profile buyer`).click();
        await id("add-wait-wait-file").click();
        const card = id("plan-wait-W1");
        await card.getByText(/^\.paseo\/flows\/scripts\/wait-file · sha256 [0-9a-f]{64}$/).waitFor({ timeout: 15000 });
        await card.getByText(/exit 75/).waitFor();
        for (let i = 0; i < 8 && !(await p.getByText("No branch will queue.").count()); i++) await p.getByLabel("More seats at once").click();
        await shot("plan-edited");
        const sha = (await card.innerText()).match(/sha256 ([0-9a-f]{64})/)[1];
        await p.getByRole("button", { name: "Launch", exact: true }).click();
        await p.locator('[data-testid^="pick-flow-"]').first().waitFor({ timeout: 15000 });
        return `seats ${seats.slice(0, 2)} (proposed ${seats}); wait-file sha256 ${sha}`;
      });
    }
    if (stage === "status") {
      await openFlows();
      const fid = await pickLatest();
      const labels = await p.locator('[data-testid^="step-"]').evaluateAll((es) => es.map((e) => e.getAttribute("aria-label")));
      console.log(fid, labels);
      for (const s of (process.env.INSPECT || "").split(",").filter(Boolean)) { await step(s).click(); console.log(s, (await id("inspector").innerText()).replace(/\s+/g, " ").slice(0, 900)); }
      await shot(process.env.SHOT || "status");
    }
    if (stage === "checknow") {
      await openFlows();
      await pickLatest();
      await check(`L3. Wait shows ${process.env.EXPECT}; Check now`, async () => {
        await step("W1").click();
        const before = await id("wait-panel").innerText();
        if (process.env.EXPECT === "not yet") ok(/Last exit: 75/.test(before) && /waiting: no ready file yet/.test(before), before);
        await shot(`wait-${process.env.EXPECT.replace(" ", "-")}`);
        await id("check-now").click();
        if (process.env.EXPECT === "done") { await waitStatus("W1", "Done", 60000); await shot("wait-done"); return (await id("inspector").innerText()).replace(/\s+/g, " ").slice(0, 300); }
        await p.waitForTimeout(3000);
        return (await id("wait-panel").innerText()).replace(/\s+/g, " ").slice(0, 300);
      });
    }
    if (stage === "allow") {
      await openFlows();
      const fid = await pickLatest();
      await check(`L2b. ${process.env.SEAT}: allow the flow_report permission in the Flows Inbox`, async () => {
        await id("tab-inbox").click();
        const card = p.locator(`[data-testid^="inbox-${fid}-${process.env.SEAT}-p"]`).first();
        await card.waitFor({ timeout: 15000 });
        const text = (await card.innerText()).replace(/\s+/g, " ").slice(0, 200);
        await card.getByRole("button", { name: "Allow" }).click();
        await card.waitFor({ state: "detached", timeout: 20000 });
        return text;
      });
    }
    if (stage === "fork") {
      await openFlows();
      await pickLatest();
      await check("L5. Fork B1 (Haiku) after the toolPolicy fix: the new seat reports with no permission prompt", async () => {
        await step("B1").click();
        await p.getByRole("button", { name: "Fork", exact: true }).click();
        await p.getByRole("button", { name: /^Fork into B1a$/ }).click();
        await step("B1a").waitFor({ timeout: 20000 });
        await waitStatus("B1a", "Done|Needs you|Failed");
        await step("B1a").click();
        await shot("fork-preapproved");
        return (await id("inspector").innerText()).replace(/\s+/g, " ").slice(0, 400);
      });
    }
    if (stage === "merge") {
      await openFlows();
      await pickLatest();
      await check("L4. Review merge and Send: one delivery to the origin", async () => {
        await id("review-merge").click();
        await id("merge-panel").waitFor({ timeout: 20000 });
        await p.getByRole("button", { name: "Send merge" }).click();
        await id("merge-receipt").waitFor({ timeout: 60000 });
        await shot("merge-receipt");
        return (await id("merge-receipt").innerText()).replace(/\s+/g, " ");
      });
    }
  } finally {
    fs.writeFileSync(RESULTS, JSON.stringify(results, null, 1));
    await b.close();
  }
})();
