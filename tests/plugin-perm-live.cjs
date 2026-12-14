// LIVE check of issue 12 (ONE Haiku session): a seat's tool permission shows in the Flows Inbox and Allow there resumes it.
// Needs: dry run off, the test-only proxy and app server, a proposed draft DRAFT_ID in ~/.paseo-flows/flows.db whose
// origin is a scratch workspace (no real chat). Prompts are allowed only inside SCRATCH; anything else is denied.
// Run: DRAFT_ID=draft-xxxx NODE_PATH=/tmp/pwtest/node_modules node tests/plugin-perm-live.cjs
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const APP = "http://localhost:8799";
const STATE = process.env.PASEO_STATE || "/tmp/pwtest/paseo-state.json";
const OUT = path.join(__dirname, "../prototypes/screenshots");
const DRAFT = process.env.DRAFT_ID;
const SCRATCH = process.env.SCRATCH || "/tmp/flows-perm-scratch";
const results = [];
const check = async (name, fn) => {
  try { const m = await fn(); results.push({ name, status: "passed", ...(m ? { message: String(m).slice(0, 400) } : {}) }); console.log("PASS", name, m ?? ""); }
  catch (e) { results.push({ name, status: "failed", message: String(e.message || e).slice(0, 400) }); console.log("FAIL", name, e.message); throw e; }
};
const ok = (c, m) => { if (!c) throw new Error(m); };
/** Every absolute path in the request must be inside the scratch folder. */
const safe = (text) => (text.match(/\/[\w./-]+/g) ?? []).every((p) => p.startsWith(SCRATCH) || p.startsWith(`/private${SCRATCH}`));

(async () => {
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1440, height: 1000 }, storageState: STATE })).newPage();
  const id = (t) => p.locator(`[data-testid="${t}"]`);
  const flowId = `flow-${DRAFT.slice(6)}`;
  const answered = [];
  try {
    await p.goto(APP, { waitUntil: "networkidle" });
    await p.waitForTimeout(3000);
    await p.getByLabel("Flows", { exact: true }).first().click();
    await id("tab-flow").waitFor({ timeout: 15000 });
    await check("L1. Live mode, draft found, Launch starts one seat", async () => {
      ok(!(await p.getByText("Dry run: no agent is created.").count()), "still in dry run");
      await id(`pick-${DRAFT}`).click();
      await p.getByRole("button", { name: "Launch", exact: true }).click();
      await id(`pick-${flowId}`).waitFor({ timeout: 15000 });
    });
    await check("L2. Each permission prompt shows in the Inbox; Allow (inside scratch) or Deny there; the seat finishes", async () => {
      const deadline = Date.now() + 6 * 60000;
      for (;;) {
        ok(Date.now() < deadline, "timed out");
        await id("tab-inbox").click();
        const card = p.locator(`[data-testid^="inbox-${flowId}-P1-p"]`).first();
        if (await card.count()) {
          const text = await card.innerText();
          if (!answered.length) await p.screenshot({ path: `${OUT}/step3-live-permission.png`, fullPage: true });
          const allow = safe(text);
          if (!allow) await card.getByLabel("Note sent with Deny (optional)").fill(`Only paths inside ${SCRATCH} are allowed.`);
          await card.getByRole("button", { name: allow ? "Allow" : "Deny" }).click();
          await card.waitFor({ state: "detached", timeout: 15000 });
          answered.push(`${allow ? "Allowed" : "Denied"}: ${text.split("\n").find((l) => l.startsWith("Waiting for permission"))}`);
          continue;
        }
        await id("tab-flow").click();
        const label = (await id("step-P1").getAttribute("aria-label")) ?? "";
        if (/, (Done|Failed)$/.test(label)) { ok(label.endsWith(", Done"), label); break; }
        await p.waitForTimeout(3000);
      }
      ok(answered.some((a) => a.startsWith("Allowed")), `no prompt was answered in Flows: ${answered.join(" | ")}`);
      await id("step-P1").click();
      await p.screenshot({ path: `${OUT}/step3-live-permission-done.png`, fullPage: true });
      return answered.join(" | ");
    });
    await check("L3. Usage is shown for the seat", async () => {
      const t = await id("inspector").getByText(/^Usage: /).innerText();
      ok(!/No usage reported/.test(t), t);
      return t;
    });
  } catch {} finally {
    fs.writeFileSync(`${OUT}/step3-live-permission-results.json`, JSON.stringify(results, null, 1));
    await b.close();
  }
  process.exit(results.length === 3 && results.every((r) => r.status === "passed") ? 0 : 1);
})();
