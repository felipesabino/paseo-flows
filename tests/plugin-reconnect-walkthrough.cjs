// Step 6: stale client reconnection, in the real Paseo web client, in DRY RUN. Page 1 stays open and goes stale (offline,
// then the proxy is killed); page 2 changes the flow meanwhile; the proxy restarts and page 1 must catch up without a reload
// and without a duplicate action. Run from the repo root:
//   node tests/wsproxy.cjs & python3 tests/spa.py & NODE_PATH=/tmp/pwtest/node_modules node tests/plugin-reconnect-walkthrough.cjs; pkill -f wsproxy.cjs; pkill -f spa.py
const { chromium } = require("playwright");
const { execFileSync, spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const APP = "http://localhost:8799";
const STATE = process.env.PASEO_STATE || "/tmp/pwtest/paseo-state.json";
const OUT = path.join(__dirname, "../prototypes/screenshots");
const DB = path.join(os.homedir(), ".paseo-flows/flows-dry.db");
const results = [];
let stop = false;
const check = async (name, fn) => {
  if (stop) return results.push({ name, status: "skipped", message: "an earlier required step failed" });
  try { await fn(); results.push({ name, status: "passed" }); console.log("PASS", name); }
  catch (e) { results.push({ name, status: "failed", message: String(e.message || e).slice(0, 300) }); console.log("FAIL", name, e.message); }
};
const must = async (name, fn) => { await check(name, fn); if (results[results.length - 1].status === "failed") stop = true; };
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const sql = (q) => execFileSync("sqlite3", ["-readonly", DB, q]).toString().trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function open(b) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 }, storageState: STATE });
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
  await p.goto(APP, { waitUntil: "networkidle" });
  await p.waitForTimeout(3000);
  await p.getByLabel("Flows", { exact: true }).first().click();
  await p.getByText("Dry run: no agent is created.").waitFor({ timeout: 15000 });
  const id = (t) => p.locator(`[data-testid="${t}"]`);
  const status = (n) => id(`step-${n}`).first().getAttribute("aria-label");
  const waitStatus = (n, s, timeout = 15000) => p.waitForFunction(([n, s]) => document.querySelector(`[data-testid="step-${n}"]`)?.getAttribute("aria-label")?.endsWith(`, ${s}`), [n, s], { timeout });
  return { ctx, p, id, status, waitStatus, errors };
}

(async () => {
  const b = await chromium.launch();
  let flowId;
  let one, two;
  try {
    one = await open(b);
    await must("R1. Page 1 launches a research flow; B1 and B2 run", async () => {
      await one.id("new-demo").click();
      await one.id("plan-preview").waitFor({ timeout: 15000 });
      const pick = await one.p.locator('[data-testid^="pick-draft-"][aria-checked="true"]').getAttribute("data-testid");
      flowId = `flow-${pick.slice("pick-draft-".length)}`;
      await one.p.getByRole("button", { name: "Launch", exact: true }).click();
      await one.waitStatus("B1", "Running");
    });

    await must("R2. Page 1 goes stale: offline, then the proxy is killed; its Pause click is kept as pending, not sent", async () => {
      await one.ctx.setOffline(true);
      execFileSync("pkill", ["-f", "wsproxy.cjs"]);
      await sleep(1000);
      await one.p.getByRole("button", { name: "Pause", exact: true }).click().catch(() => {});
      await sleep(1500);
      ok(sql(`SELECT count(*) FROM events WHERE flow_id='${flowId}' AND type='flow.paused'`) === "0", "a pause reached the daemon while offline");
      await one.p.getByText(/Not sent yet: no connection/).first().waitFor({ timeout: 10000 });
      await one.p.screenshot({ path: `${OUT}/step6-pending-click.png`, fullPage: true });
    });

    await must("R3. The proxy restarts; page 2 reports B1 done while page 1 is still stale", async () => {
      spawn("node", [path.join(__dirname, "wsproxy.cjs")], { detached: true, stdio: "ignore" }).unref();
      await sleep(1000);
      two = await open(b);
      await two.id(`pick-${flowId}`).click();
      await two.id(`step-B1`).first().click();
      await two.id("simulate").getByText("Simulate: Done with 2 findings", { exact: true }).click();
      await two.waitStatus("B1", "Done");
      ok(!(await one.status("B1")).endsWith(", Done"), "page 1 updated while offline");
    });

    await must("R4. Page 1 reconnects without a reload, catches up (B1 Done) and its pending Pause is sent", async () => {
      await one.ctx.setOffline(false);
      await one.waitStatus("B1", "Done", 60000);
      await one.p.getByText("Flow paused").first().waitFor({ timeout: 30000 });
      ok(!(await one.p.getByText(/Not sent yet: no connection/).count()), "the pending notice stayed after the click was sent");
      await one.p.screenshot({ path: `${OUT}/step6-reconnected.png`, fullPage: true });
    });

    await must("R5. No duplicate action: one pause, one B1 report, every user action key once", async () => {
      await sleep(2000);
      ok(sql(`SELECT count(*) FROM events WHERE flow_id='${flowId}' AND type='flow.paused'`) === "1", "pause count is not 1");
      ok(sql(`SELECT count(*) FROM events WHERE flow_id='${flowId}' AND type='turn.completed'`) === "1", "B1 report count is not 1");
      ok(sql(`SELECT count(*) - count(DISTINCT key) FROM events WHERE flow_id='${flowId}'`) === "0", "a key repeats");
      const again = sql(`SELECT count(*) FROM outbox WHERE flow_id='${flowId}' AND op_key LIKE '%:launch' AND op_key NOT LIKE '%#1:launch'`);
      ok(again === "0", `${again} seats launched a second time`);
    });

    await check("R6. Page 1 acts after reconnecting: Resume applies once", async () => {
      await one.p.getByRole("button", { name: "Resume", exact: true }).click();
      await one.p.getByText("Flow running").first().waitFor({ timeout: 10000 });
      ok(sql(`SELECT count(*) FROM events WHERE flow_id='${flowId}' AND type='flow.resumed'`) === "1", "resume count is not 1");
    });
  } finally {
    stop = false;
    await check("R7. No page errors", async () => ok(![...(one?.errors ?? []), ...(two?.errors ?? [])].length, [...(one?.errors ?? []), ...(two?.errors ?? [])].join(" | ")));
    if (flowId) await check("R8. Clean up: the test flow is cancelled", async () => {
      await one.p.getByRole("button", { name: "Cancel flow", exact: true }).click();
      await one.p.getByRole("button", { name: "Yes, cancel the flow" }).click();
      await one.p.getByText("Flow cancelled").first().waitFor({ timeout: 10000 });
    });
    fs.writeFileSync(`${OUT}/step6-reconnect-results.json`, JSON.stringify({ flowId, results }, null, 1));
    await b.close();
  }
  process.exit(results.every((r) => r.status === "passed") ? 0 : 1);
})();
