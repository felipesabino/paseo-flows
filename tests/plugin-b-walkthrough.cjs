// Step 3 and 4 walkthrough of the B research flow against the real Paseo web client, in DRY RUN (~/.paseo-flows/dry-run).
// Needs the test-only proxy (127.0.0.1:8798) and app server (127.0.0.1:8799) and the storage state (see docs/progress.md).
// Run: node tests/wsproxy.cjs & python3 tests/spa.py & NODE_PATH=/tmp/pwtest/node_modules node tests/plugin-b-walkthrough.cjs; pkill -f wsproxy.cjs; pkill -f spa.py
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
    await page?.screenshot({ path: `/tmp/pwtest/step3-fail-${name.split(".")[0]}.png`, fullPage: true }).catch(() => {});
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
  const shot = (n) => p.screenshot({ path: `${OUT}/step3-${n}.png`, fullPage: true });
  const shot4 = (n) => p.screenshot({ path: `${OUT}/step4-${n}.png`, fullPage: true });
  const panel = () => id("wait-panel");
  const step = (n) => id(`step-${n}`).first();
  const status = async (n) => (await step(n).getAttribute("aria-label")).split(", ").pop();
  const waitStatus = (n, s) => p.waitForFunction(([n, s]) => document.querySelector(`[data-testid="step-${n}"]`)?.getAttribute("aria-label")?.endsWith(`, ${s}`), [n, s], { timeout: 15000 });
  const simulate = async (n, preset) => { await step(n).click(); await id("simulate").getByText(`Simulate: ${preset}`).click(); };
  let flowId;

  try {
    await p.goto(APP, { waitUntil: "networkidle" });
    await p.waitForTimeout(3000);

    await must("1. Flows opens with the dry-run banner", async () => {
      await p.getByLabel("Flows", { exact: true }).first().click();
      await p.getByText("Dry run: no agent is created.").waitFor({ timeout: 15000 });
      ok(/surface\/flows/.test(p.url()), `url ${p.url()}`);
    });

    await must("2. New demo flow shows the plan preview", async () => {
      await id("new-demo").click();
      await id("plan-preview").waitFor({ timeout: 15000 });
      const pick = await p.locator('[data-testid^="pick-draft-"][aria-checked="true"]').getAttribute("data-testid");
      flowId = `flow-${pick.slice("pick-draft-".length)}`;
      await shot("1440-plan");
    });

    await check("3. Removing B3 drops it from the join; Restore brings it back", async () => {
      await p.getByLabel("Remove B3").click();
      await p.getByText(/join · join · All branches report · after B1, B2$/).waitFor();
      await p.getByLabel("Restore B3").click();
      await p.getByText(/after B1, B2, B3$/).waitFor();
    });

    await must("S4-1. Plan preview: Add wait shows each script's path, sha256 and content", async () => {
      await id("add-wait-wait-ci").click();
      await id("add-wait-wait-ci").click();
      for (const w of ["W1", "W2"]) {
        const card = id(`plan-wait-${w}`);
        await card.getByText(/^\.paseo\/flows\/scripts\/wait-ci · sha256 [0-9a-f]{64}$/).waitFor({ timeout: 10000 });
        await card.getByText(/Dry run: Flows never reads or runs wait-ci/).waitFor();
      }
      await id("plan-waits").screenshot({ path: `${OUT}/step4-1440-plan-waits.png` });
    });

    await must("4. Max 3 at once, Launch starts B1-B3 (Models 3/3)", async () => {
      await p.getByLabel("More seats at once").click();
      await p.getByRole("button", { name: "Launch", exact: true }).click();
      await p.waitForFunction(() => document.querySelector('[data-testid="models"]')?.textContent === "Models 3/3", null, { timeout: 15000 });
      ok(await p.getByText(flowId).first().isVisible(), `flow ${flowId} not shown`);
      for (const n of ["B1", "B2", "B3"]) ok((await status(n)) === "Running", `${n} is ${await status(n)}`);
      await shot("1440-running");
    });

    await must("5. Simulate B1 done with 2 findings", async () => {
      await simulate("B1", "Done with 2 findings");
      await waitStatus("B1", "Done");
      await p.getByText("F-B1-2").waitFor();
    });

    await check("5b. Usage: card, inspector and flow bar show tokens, no invented $", async () => {
      await step("B1").getByText("Usage 2.0k in · 300 out tokens").waitFor({ timeout: 10000 });
      await id("inspector").getByText("Usage: 1200 input · 800 cache read · 300 output tokens over 1 turn · Cost not reported by provider").waitFor();
      await p.getByText(/^Flow usage: 1200 input · 800 cache read · 300 output tokens over 1 turn/).waitFor();
      ok(!(await p.getByText(/\$\d/).count()), "a $ figure is shown");
      await shot("1440-usage");
    });

    await must("S4-2. Script wait card: not yet, Check now, then the three simulated results", async () => {
      await waitStatus("W1", "Waiting");
      await step("W1").getByText("Script wait-ci").waitFor();
      await step("W1").getByText(/^exit 75 · next check \d\d:\d\d$/).waitFor({ timeout: 10000 });
      await step("W1").click();
      await panel().getByText("Last output: Dry run: script not run (simulated not yet)").waitFor();
      await panel().getByText(/^Last exit: 75 · 1 check · next check at \d\d:\d\d$/).waitFor();
      await shot4("1440-wait");
      await id("check-now").click();
      await panel().getByText(/^Last exit: 75 · 2 checks/).waitFor({ timeout: 10000 });
      await panel().getByText("Simulate check: not yet").click();
      await panel().getByText(/^Last exit: 75 · 3 checks/).waitFor({ timeout: 10000 });
      ok((await status("W1")) === "Waiting", `W1 is ${await status("W1")}`);
      await panel().getByText("Simulate check: done").click();
      await waitStatus("W1", "Done");
      await id("inspector").getByText("Exit 0 · Dry run: simulated done").waitFor();
      await step("W2").click();
      await panel().getByText("Simulate check: failed").click();
      await waitStatus("W2", "Failed");
      await id("inspector").getByText("Exit 1 · Dry run: simulated failure").waitFor();
      await shot4("1440-wait-failed");
    });

    await must("5c. Permission request: B3 needs you, keeps its slot; Allow in the Inbox resumes it", async () => {
      const before = await id("models").innerText();
      await simulate("B3", "Permission request");
      await waitStatus("B3", "Needs you");
      await p.getByText(/^Waiting for permission: Shell command · wc -l notes.txt$/).first().waitFor();
      ok(await id("models").innerText() === before, `B3 lost its model slot while waiting (${before} -> ${await id("models").innerText()})`);
      await id("tab-inbox").click();
      const card = id(`inbox-${flowId}-B3-p1`);
      await card.waitFor();
      ok(await card.getByRole("button", { name: "Deny" }).isVisible(), "no Deny button");
      await shot("1440-permission");
      await card.getByRole("button", { name: "Allow" }).click();
      await card.waitFor({ state: "detached", timeout: 10000 });
      await id("tab-flow").click();
      await waitStatus("B3", "Running");
      await step("B3").click();
      await p.getByText("Permission Shell command · wc -l notes.txt · Allowed in Flows").waitFor();
    });

    await must("6. Simulate B2 question; it shows in the inbox with options", async () => {
      await simulate("B2", "Question with 2 options");
      await waitStatus("B2", "Needs you");
      await id("needs-filter").click();
      await shot("1440-needs-filter");
      await id("needs-filter").click();
      await id("tab-inbox").click();
      const card = id(`inbox-${flowId}-B2-q1`);
      await card.waitFor();
      await card.getByRole("radio", { name: "Yes, as a separate segment" }).click();
      await card.getByLabel("Add a note (optional)").fill("Keep them out of the totals.");
      await card.getByText("Yes, as a separate segment\nKeep them out of the totals.").waitFor();
      await shot("1440-inbox-answer");
      await card.getByRole("button", { name: "Send to B2" }).click();
      await card.waitFor({ state: "detached", timeout: 10000 });
    });

    await must("7. Answer goes to the same session: B2 runs again, then B3 done", async () => {
      await id("tab-flow").click();
      await waitStatus("B2", "Running");
      await step("B2").click();
      await p.getByText(/#2 via send .* sent "Yes, as a separate segment/).waitFor();
      await simulate("B3", "Done with 2 findings");
      await waitStatus("B3", "Done");
    });

    await check("S4-3. Cost label: a Claude seat shows tokens and a $ equivalent that is not a charge", async () => {
      await step("B2").click();
      await id("inspector").getByText(/^Usage: 1200 input · 800 cache read · 300 output tokens over 1 turn · \$0\.042 equivalent · not a charge on a plan account$/).waitFor({ timeout: 10000 });
      await p.getByText(/^Flow usage: .* \$0\.042 equivalent \(1 of 3 turns priced\) · not a charge on a plan account$/).waitFor();
      await step("B1").click();
      await id("inspector").getByText(/Cost not reported by provider$/).waitFor();
      await shot4("1440-cost");
    });

    await check("S4-4. Inbox tab counts merge items, like the Inbox header", async () => {
      await id("tab-inbox").click();
      const head = await p.getByText(/^Inbox · \d+ needs? you$/).innerText();
      const n = Number(head.match(/(\d+)/)[1]);
      ok(n >= 1 && await id(`inbox-merge-${flowId}`).isVisible(), `no merge item: ${head}`);
      ok((await id("tab-inbox").innerText()) === `Inbox (${n})`, `tab says ${await id("tab-inbox").innerText()}, header says ${head}`);
      await shot4("1440-inbox-count");
      await id("tab-flow").click();
    });

    await check("8. Fork B2 into B2a: dashed history edge", async () => {
      await step("B2").click();
      await p.getByRole("button", { name: "Fork", exact: true }).click();
      await p.getByRole("button", { name: "Fork into B2a" }).click();
      await step("B2a").waitFor({ timeout: 10000 });
      await p.getByText("history", { exact: true }).first().waitFor();
      const [a, f] = [await step("B2").boundingBox(), await step("B2a").boundingBox()];
      ok(a.x === f.x && f.y > a.y, `B2a is not below B2 in its column: ${JSON.stringify({ a, f })}`); // edges cannot cross (unit test graph-layout)
      await shot("1440-forked");
    });

    await must("9. Review merge: B1 and B3 included, B2 and B2a not yet, all Accept", async () => {
      await id("review-merge").click();
      await id("merge-panel").waitFor({ timeout: 10000 });
      await p.getByText("Merge preview · basis B1 r1, B3 r1").waitFor();
      await p.getByText(/Not included yet: B2 \(running\), B2a \(running\)/).waitFor();
      const out = await id("merge-outgoing").innerText();
      ok(["F-B1-1", "F-B1-2", "F-B3-1", "F-B3-2"].every((k) => out.includes(`[${k}]`)) && /Summary: /.test(out), out);
      await shot("1440-merge");
    });

    await check("10. A newer B1 revision makes the preview stale; Review again", async () => {
      await step("B1").click();
      await p.getByRole("button", { name: "Follow up", exact: true }).click();
      await p.getByRole("radio", { name: "Show the primary source for each claim." }).click();
      await p.getByRole("button", { name: "Send to B1" }).click();
      await waitStatus("B1", "Running");
      await simulate("B1", "Done with 2 findings");
      await waitStatus("B1", "Done");
      await id("back-to-merge").click();
      await id("merge-stale").waitFor({ timeout: 10000 });
      await shot("1440-merge-stale");
      await p.getByRole("button", { name: "Review again" }).click();
      await p.getByText("Merge preview · basis B1 r2, B3 r1").waitFor({ timeout: 10000 });
    });

    await must("11. Challenge F-B3-1 with a suggested reply and send the merge", async () => {
      await p.getByLabel("Challenge F-B3-1").click();
      await p.getByRole("radio", { name: "Find a second independent source." }).click();
      await p.getByText("Then to B3").waitFor();
      const out = await id("merge-outgoing").innerText();
      ok(/Challenged: F-B3-1\./.test(out) && !out.includes("[F-B3-1]"), out);
      await shot("1440-merge-challenge");
      await p.getByRole("button", { name: "Send merge" }).click();
      await id("merge-receipt").waitFor({ timeout: 15000 });
      await p.getByText(/Receipt: dry-/).waitFor();
      await waitStatus("B3", "Running");
      await shot("1440-merge-receipt");
    });

    await check("12. Edit a profile: a new version, running flows keep theirs", async () => {
      await id("tab-profiles").click();
      const card = id("profile-buyer");
      const before = await card.innerText();
      const v = Number(before.match(/buyer · v(\d+)/)[1]);
      await card.getByLabel("Edit profile buyer").click();
      await card.getByLabel("Model (optional)").fill(`gpt-6-luna`);
      await card.getByText("Running flows keep the version they pinned.", { exact: false }).waitFor();
      await card.getByRole("button", { name: `Save as v${v + 1}` }).click();
      await card.getByText(`buyer · v${v + 1}`).waitFor({ timeout: 10000 });
      ok(new RegExp(`v${v} · used by .*${flowId}`).test(await card.innerText()), "the flow does not pin the earlier version");
      await shot("1440-profiles");
    });

    await check("13. 390 px shows the dependency-ordered list and stacked inspector", async () => {
      await p.setViewportSize({ width: 390, height: 844 });
      await id("tab-flow").click();
      await p.getByText("Steps in dependency order").waitFor();
      const w = await p.evaluate(() => document.documentElement.scrollWidth);
      ok(w <= 392, `page is ${w}px wide`);
      await step("B1").click();
      await shot("390-list");
      await p.setViewportSize({ width: 1440, height: 1000 });
    });

    await check("13b. Dark theme screenshot", async () => {
      await p.emulateMedia({ colorScheme: "dark" });
      await p.waitForTimeout(800);
      await step("B3").click();
      await shot("1440-dark");
      await p.emulateMedia({ colorScheme: "light" });
    });

    await check("14. Cancel asks to confirm and cancels the flow", async () => {
      await p.getByRole("button", { name: "Cancel flow" }).click();
      await p.getByText(/Remote work needs its own cancellation/).waitFor();
      await p.getByRole("button", { name: "Yes, cancel the flow" }).click();
      await p.getByText("Flow cancelled", { exact: true }).waitFor({ timeout: 10000 });
    });

    await check("16. A draft can be deleted after a confirmation", async () => {
      await id("new-demo").click();
      await id("plan-preview").waitFor({ timeout: 15000 });
      const pick = await p.locator('[data-testid^="pick-draft-"][aria-checked="true"]').getAttribute("data-testid");
      await id("delete-draft").click();
      await p.getByText("Nothing ran from this draft. The plan text is lost.").waitFor();
      await p.getByRole("button", { name: "Yes, delete the draft" }).click();
      await id(pick).waitFor({ state: "detached", timeout: 10000 });
    });

    await check("17. A flow whose seats are done stays active as Ready to merge until the merge is sent", async () => {
      await id("new-demo").click();
      await id("plan-preview").waitFor({ timeout: 15000 });
      const pick = await p.locator('[data-testid^="pick-draft-"][aria-checked="true"]').getAttribute("data-testid");
      const f2 = `flow-${pick.slice("pick-draft-".length)}`;
      await p.getByRole("button", { name: "Launch", exact: true }).click();
      await id(`pick-${f2}`).waitFor({ timeout: 15000 });
      for (const n of ["B1", "B2", "B3"]) { await waitStatus(n, "Running"); await simulate(n, "Done with 2 findings"); await waitStatus(n, "Done"); }
      await p.getByText("Ready to merge", { exact: true }).waitFor({ timeout: 10000 });
      ok(/Ready to merge/.test(await id(`pick-${f2}`).innerText()), "the picker does not say Ready to merge");
      await shot("1440-ready-to-merge");
      await id("review-merge").click();
      await p.getByRole("button", { name: "Send merge" }).click();
      await id("merge-receipt").waitFor({ timeout: 15000 });
      await id(`pick-${f2}`).waitFor({ state: "detached", timeout: 10000 });
      await p.getByRole("button", { name: /^Finished \(/ }).waitFor();
    });
  } finally {
    stop = false;
    await check("15. No console errors", async () => ok(errors.length === 0, errors.join(" | ")));
    fs.writeFileSync(`${OUT}/step4-results.json`, JSON.stringify(results, null, 1));
    await b.close();
  }
  process.exit(results.every((r) => r.status === "passed") ? 0 : 1);
})();
