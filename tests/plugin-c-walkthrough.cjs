// Step 4b walkthrough of the prototype C pipeline against the real Paseo web client, in DRY RUN (~/.paseo-flows/dry-run).
// the remote service is the in-memory simulator (plugin/server/remote-job-sim.ts); nothing real runs. Needs the test-only proxy and app server.
// Run: node tests/wsproxy.cjs & python3 tests/spa.py & NODE_PATH=/tmp/pwtest/node_modules node tests/plugin-c-walkthrough.cjs; pkill -f wsproxy.cjs; pkill -f spa.py
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const APP = "http://localhost:8799";
const STATE = process.env.PASEO_STATE || "/tmp/pwtest/paseo-state.json";
const OUT = path.join(__dirname, "../prototypes/screenshots");
const results = [];
let stop = false;
let page;
const check = async (name, fn) => {
  if (stop) return results.push({ name, status: "skipped", message: "an earlier required step failed" });
  try { await fn(); results.push({ name, status: "passed" }); console.log("PASS", name); }
  catch (e) {
    results.push({ name, status: "failed", message: String(e.message || e).slice(0, 300) }); console.log("FAIL", name, e.message);
    await page?.screenshot({ path: `/tmp/pwtest/step4c-fail-${name.split(".")[0]}.png`, fullPage: true }).catch(() => {});
  }
};
const must = async (name, fn) => { await check(name, fn); if (results[results.length - 1].status === "failed") stop = true; };
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 }, storageState: STATE });
  const p = await ctx.newPage();
  page = p;
  const errors = [];
  p.on("console", (m) => m.type() === "error" && !/localhost:6767/.test(m.text()) && errors.push(m.text().slice(0, 200)));
  p.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
  const id = (t) => p.locator(`[data-testid="${t}"]`);
  const shot = (n) => p.screenshot({ path: `${OUT}/step4c-${n}.png`, fullPage: true });
  const panel = () => id("wait-panel");
  const step = (n) => id(`step-${n}`).first();
  const status = async (n) => (await step(n).getAttribute("aria-label")).split(", ").pop();
  const waitStatus = (n, s) => p.waitForFunction(([n, s]) => document.querySelector(`[data-testid="step-${n}"]`)?.getAttribute("aria-label")?.endsWith(`, ${s}`), [n, s], { timeout: 15000 });
  const simulate = async (n, preset) => { await step(n).click(); await id("simulate").getByText(`Simulate: ${preset}`).click(); };
  const sim = async (n, label) => { await step(n).click(); await panel().getByText(`Simulate: ${label}`, { exact: true }).click(); };
  const inbox = async () => { await id("tab-inbox").click(); };
  const flowTab = async () => { await id("tab-flow").click(); };
  const approve = async (gate) => {
    await inbox();
    const card = p.locator(`[data-testid^="inbox-${flowId}-${gate}-q"]`).first();
    await card.waitFor({ timeout: 10000 });
    await card.getByRole("button", { name: "Approve" }).click();
    await card.waitFor({ state: "detached", timeout: 10000 });
    await flowTab();
  };
  let flowId;

  try {
    await p.goto(APP, { waitUntil: "networkidle" });
    await p.waitForTimeout(3000);

    await must("C1. Flows opens in dry run; New pipeline demo shows the plan with job-status waits", async () => {
      await p.getByLabel("Flows", { exact: true }).first().click();
      await p.getByText("Dry run: no agent is created.").waitFor({ timeout: 15000 });
      await id("new-pipeline-demo").click();
      await id("plan-preview").waitFor({ timeout: 15000 });
      const pick = await p.locator('[data-testid^="pick-draft-"][aria-checked="true"]').getAttribute("data-testid");
      flowId = `flow-${pick.slice("pick-draft-".length)}`;
      for (const w of ["watch", "run", "validate"]) await id(`plan-wait-${w}`).getByText(/^\.paseo\/flows\/scripts\/job-status · sha256 [0-9a-f]{64}$/).waitFor({ timeout: 10000 });
      await shot("1440-plan");
    });

    await must("C2. Launch: build runs; watch waits on the backfill's lease with telemetry and no model slot", async () => {
      await p.getByRole("button", { name: "Launch", exact: true }).click();
      await id(`pick-${flowId}`).waitFor({ timeout: 15000 });
      await waitStatus("build", "Running");
      await waitStatus("watch", "Waiting");
      await step("watch").getByText(/^lease taken · next check \d\d:\d\d · \d+ min$/).waitFor({ timeout: 10000 });
      await step("watch").click();
      await panel().getByText("Lease: held by nightly-backfill #4821").waitFor();
      await panel().getByText(/^Last check \d\d:\d\d · next check \d\d:\d\d · elapsed \d+ min · no model slot$/).waitFor();
      await shot("1440-watch");
    });

    await must("C3. Build and review done; freeing the lease finishes watch; the release gate needs you and is approved", async () => {
      await simulate("build", "Done with 2 findings");
      await waitStatus("review", "Running");
      await simulate("review", "Done with 2 findings");
      await waitStatus("review", "Done");
      await sim("watch", "free the lease");
      await waitStatus("watch", "Done");
      await waitStatus("release", "Needs you");
      await approve("release");
      await waitStatus("release", "Done");
    });

    await must("C4. The run is submitted under our lease: card and inspector show lease, submission and revision", async () => {
      await waitStatus("run", "Waiting");
      await step("run").getByText(/^lease ours · run-1 · next check \d\d:\d\d · \d+ min$/).waitFor({ timeout: 10000 });
      await step("run").click();
      await panel().getByText("Lease: ours (run-1)", { exact: false }).waitFor();
      await panel().getByText("Submission: ingest-v2.4 → run-1").waitFor();
      await panel().getByText(/^Deployed revision: sha256:/).waitFor();
      await shot("1440-run");
    });

    await must("C5. Lease loss: run Unknown, a blocker in the inspector and Inbox, the release gate revoked and Approve disabled", async () => {
      await sim("run", "lose the lease");
      await waitStatus("run", "Unknown");
      await panel().getByText(/^Lease lost at run: now held by manual-fix by on-call\./).first().waitFor({ timeout: 10000 });
      await waitStatus("release", "Needs you");
      await waitStatus("validate", "Blocked");
      await shot("1440-lease-lost");
      await inbox();
      const blocker = p.locator('[data-testid^="blocker-run-b"]').first();
      await blocker.waitFor();
      await blocker.getByRole("button", { name: "Recheck now" }).waitFor();
      const gate = p.locator(`[data-testid^="inbox-${flowId}-release-q"]`).first();
      await gate.getByText(/^Release blocked: Lease lost at run/).waitFor();
      ok(await gate.getByRole("button", { name: "Approve" }).isDisabled(), "Approve is enabled while the release is blocked");
      await shot("1440-inbox-blocked");
      await flowTab();
    });

    await must("C6. Restore: the run takes its lease back, a check clears the blocker, the release is approved again", async () => {
      await sim("run", "restore");
      await waitStatus("run", "Waiting");
      await panel().getByText("Lease: ours (run-1)", { exact: false }).waitFor({ timeout: 10000 });
      ok(!(await p.locator('[data-testid^="blocker-"]').count()), "a blocker is still shown");
      await approve("release");
      await waitStatus("release", "Done");
    });

    await must("C7. Unknown submission: run Unknown (never done), blocker shown; restore clears it", async () => {
      await sim("run", "unknown submission");
      await waitStatus("run", "Unknown");
      await panel().getByText(/^Unknown submission at run: the remote cannot match ingest-v2.4 to one job\./).first().waitFor({ timeout: 10000 });
      await panel().getByText("Submission: ingest-v2.4 unknown: cannot be matched to one job").waitFor();
      await shot("1440-unknown-submission");
      await sim("run", "restore");
      await waitStatus("run", "Waiting");
      await approve("release");
      await waitStatus("release", "Done");
    });

    await must("C8. Failed data check: validate Failed, publish never opens, Stop the release cancels what is left", async () => {
      await sim("run", "finish, data check fails");
      await waitStatus("run", "Done");
      await waitStatus("validate", "Failed");
      await step("validate").click();
      await id("inspector").getByText("Exit 1 · Row count −18% vs yesterday (tolerance ±5%)").waitFor({ timeout: 10000 });
      await panel().getByText(/^Failed data check at validate: Row count −18%/).first().waitFor();
      ok((await status("publish")) === "Blocked", `publish is ${await status("publish")}`);
      await shot("1440-data-check-failed");
      await inbox();
      const blocker = p.locator('[data-testid^="blocker-validate-b"]').first();
      await blocker.getByRole("button", { name: "Stop the release" }).click();
      await blocker.getByRole("button", { name: "Confirm: stop the release" }).click();
      await blocker.waitFor({ state: "detached", timeout: 10000 });
      await flowTab();
      await waitStatus("publish", "Cancelled");
      await waitStatus("report", "Cancelled");
      await step("publish").click();
      await id("inspector").getByText(/^You stopped the release: Failed data check at validate/).waitFor();
      await shot("1440-stopped");
    });
  } finally {
    stop = false;
    await check("C9. No console errors", async () => ok(errors.length === 0, errors.join(" | ")));
    fs.writeFileSync(`${OUT}/step4c-results.json`, JSON.stringify(results, null, 1));
    await b.close();
  }
  process.exit(results.every((r) => r.status === "passed") ? 0 : 1);
})();
