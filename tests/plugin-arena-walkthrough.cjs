// Step 5 walkthrough (+ step 6 checks S6-1, S6-2): Arena and Interrogate on fakes, in the real Paseo web client, in DRY RUN (~/.paseo-flows/dry-run).
// No agent runs: seats report through the dry-run Simulate presets. Needs the test-only proxy and app server.
// Run: node tests/wsproxy.cjs & python3 tests/spa.py & NODE_PATH=/tmp/pwtest/node_modules node tests/plugin-arena-walkthrough.cjs; pkill -f wsproxy.cjs; pkill -f spa.py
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
    await page?.screenshot({ path: `/tmp/pwtest/step5-fail-${name.split(".")[0]}.png`, fullPage: true }).catch(() => {});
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
  const shot = (n) => p.screenshot({ path: `${OUT}/step5-${n}.png`, fullPage: true });
  const step = (n) => id(`step-${n}`).first();
  const waitStatus = (n, s) => p.waitForFunction(([n, s]) => document.querySelector(`[data-testid="step-${n}"]`)?.getAttribute("aria-label")?.endsWith(`, ${s}`), [n, s], { timeout: 15000 });
  const simulate = async (n, preset) => { await step(n).click(); await id("simulate").getByText(`Simulate: ${preset}`, { exact: true }).click(); };
  const newDraft = async (template) => {
    await id("tab-flow").click();
    await id("new-demo").click();
    await id("plan-preview").waitFor({ timeout: 15000 });
    const pick = await p.locator('[data-testid^="pick-draft-"][aria-checked="true"]').getAttribute("data-testid");
    await id(`template-${template}`).click();
    return `flow-${pick.slice("pick-draft-".length)}`;
  };
  const launch = async (flowId) => { await p.getByRole("button", { name: "Launch", exact: true }).click(); await id(`pick-${flowId}`).waitFor({ timeout: 15000 }); };
  let arena, inter;

  try {
    await p.goto(APP, { waitUntil: "networkidle" });
    await p.waitForTimeout(3000);
    await p.getByLabel("Flows", { exact: true }).first().click();
    await p.getByText("Dry run: no agent is created.").waitFor({ timeout: 15000 });

    await must("S5-1. Arena template: pinned roles, identical candidate briefs, the budget line and the pstack warning", async () => {
      arena = await newDraft("arena");
      await id("plan-template").getByText("Pinned roles: candidate@v1, judge@v1, verifier@v1").waitFor({ timeout: 10000 });
      await id("plan-check").getByText(/^Plan check · 4 launches of a budget of 12 \(operator limit 12\)$/).waitFor();
      await id("plan-check").getByText(/^Warning: Seat "judge" runs on codex, which has no pstack skills/).waitFor();
      const tasks = await Promise.all(["A", "B"].map((s) => id(`plan-seat-${s}`).getByLabel(`Task for ${s}`).inputValue()));
      ok(tasks[0] === tasks[1], `candidate tasks differ: ${tasks.join(" | ")}`);
      await shot("1440-arena-plan");
    });

    await must("S5-2. Capability check refuses a candidate without an isolated copy; Launch is disabled until it is fixed", async () => {
      const orig = await id("plan-seat-A").locator('[role="radio"][aria-checked="true"]').getAttribute("aria-label");
      await p.getByRole("radio", { name: "A profile analyst" }).click();
      await id("plan-check").getByText(/^Refused: Seat "A" \(role candidate@v1\) must use a profile with an isolated copy; analyst has webAndOwnReports\.$/).waitFor({ timeout: 10000 });
      ok(await p.getByRole("button", { name: "Launch", exact: true }).isDisabled(), "Launch is enabled with a refused plan");
      await shot("1440-arena-refused");
      await p.getByRole("radio", { name: orig, exact: true }).click();
      await id("plan-check").getByText(/^Warning: Seat "judge"/).waitFor();
      ok(!(await id("plan-check").getByText(/^Refused:/).count()), "still refused after the fix");
    });

    await must("S5-3. Launch: both candidates run blind (no profile on cards, inspector or comparison); follow-up and fork are off", async () => {
      await launch(arena);
      await waitStatus("A", "Running");
      await waitStatus("B", "Running");
      for (const s of ["A", "B"]) await step(s).getByText("Candidate · blind").waitFor();
      await id("arena-cand-A").getByText("Candidate A", { exact: true }).waitFor();
      await step("A").click();
      await id("inspector").getByText(/^Candidate: profile, provider and model stay hidden/).waitFor();
      ok(await id("inspector").getByRole("button", { name: "Follow up" }).isDisabled(), "Follow up enabled for a blind candidate");
      ok(await id("inspector").getByRole("button", { name: "Fork" }).isDisabled(), "Fork enabled for a blind candidate");
      const text = await id("arena-panel").innerText();
      ok(!/builder|challenger|claude|codex/i.test(text.split("Judge")[0]), "the comparison shows a profile or provider before selection");
      await shot("1440-arena-running");
    });

    await must("S6-1. A blind candidate's permission card shows a neutral tool label, never the provider's tool name", async () => {
      await step("A").click();
      await id("simulate").getByText("Simulate: Permission request", { exact: true }).click();
      await waitStatus("A", "Needs you");
      await id("tab-inbox").click();
      const card = p.locator(`[data-testid^="inbox-${arena}-A-p"]`).first();
      await card.getByText("Waiting for permission: Shell command · wc -l notes.txt", { exact: true }).waitFor({ timeout: 10000 });
      const text = await card.innerText();
      ok(!/codex|claude|bash|gpt|haiku|builder|challenger/i.test(text), `the card names a provider: ${text}`);
      await shot("1440-blind-permission");
      await card.getByRole("button", { name: "Allow" }).click();
      await card.waitFor({ state: "detached", timeout: 10000 });
      await id("tab-flow").click();
      await waitStatus("A", "Running");
    });

    await must("S5-4. Candidates and the judge report; the comparison shows summaries and findings side by side; the pick needs you", async () => {
      await simulate("A", "Candidate: checks pass");
      await simulate("B", "Candidate: a check fails");
      await waitStatus("judge", "Running");
      await simulate("judge", "Judge: scores");
      await waitStatus("pick", "Needs you");
      await id("arena-cand-A").getByText("A handles empty input with a guard in parse().").waitFor();
      await id("arena-cand-B").getByText(/^\$ npm test -- parser → 1 failed: empty input/).waitFor();
      await id("arena-judge").getByText("Recommends A as the base.").waitFor();
      await id("arena-selection").getByText(/^Pick the winner in the Inbox\. No candidate is picked or merged automatically\.$/).waitFor();
      ok((await step("verify").getAttribute("aria-label")).endsWith(", Blocked"), "verify started before the pick");
      await shot("1440-arena-compare");
    });

    await must("S5-5. Inbox selection gate: blind options, Pick disabled until chosen; picking A reveals labels and starts a separate verifier", async () => {
      await id("tab-inbox").click();
      const card = p.locator(`[data-testid^="inbox-${arena}-pick-q"]`).first();
      await card.getByText("Selection: Pick the winning candidate, or no winner").waitFor({ timeout: 10000 });
      ok(await card.getByRole("button", { name: "Pick a candidate" }).isDisabled(), "Pick is enabled before a choice");
      await card.getByRole("button", { name: "No winner" }).waitFor();
      await shot("1440-arena-inbox");
      await card.getByText("Candidate A", { exact: true }).click();
      await card.getByRole("button", { name: "Pick A" }).click();
      await card.waitFor({ state: "detached", timeout: 10000 });
      await id("tab-flow").click();
      await waitStatus("pick", "Done");
      await waitStatus("verify", "Running");
      await id("arena-cand-A").getByText(/^Candidate A = \w+ · (claude|codex).* · picked$/).waitFor();
      await id("arena-selection").getByText("You picked A. Nothing merges on its own.").waitFor();
    });

    await must("S5-6. Verification result: the separate seat reports on the selected candidate", async () => {
      await simulate("verify", "Verifier: checks pass");
      await waitStatus("verify", "Done");
      await id("arena-verify").getByText("Verification · separate seat · checks A").waitFor();
      await id("arena-verify").getByText("Reran the selected candidate's checks in a clean copy: all pass.").waitFor();
      await shot("1440-arena-verified");
    });

    await must("S6-2. A finished arena lists its seat branches; Delete seat branches asks first, then deletes them once", async () => {
      await waitStatus("verify", "Done");
      const box = id("seat-branches");
      await box.getByText(`4 seat branches in the origin repo (flows/${arena}/…).`).waitFor({ timeout: 10000 });
      await box.getByRole("button", { name: "Delete seat branches" }).click();
      for (const b of ["A-1", "B-1", "judge-1", "verify-1"]) await box.getByText(`flows/${arena}/${b}`, { exact: true }).waitFor();
      await shot("1440-delete-branches");
      await box.getByRole("button", { name: "Yes, delete 4" }).click();
      await id("seat-branches-status").getByText("Seat branches deleted (4 removed)").waitFor({ timeout: 15000 });
      ok(!(await box.getByRole("button", { name: "Delete seat branches" }).count()), "Delete is still offered after the delete");
    });

    await must("S5-7. Interrogate: reviewers with different hypotheses, then a reproducer; the answer groups confirmed, unconfirmed and dismissed", async () => {
      inter = await newDraft("interrogate");
      await id("plan-template").getByText("Pinned roles: reviewer@v1, reproducer@v1").waitFor({ timeout: 10000 });
      await launch(inter);
      await waitStatus("R1", "Running");
      await id("interrogate-R1").getByText("R1 · It gives a wrong result on an edge input").waitFor();
      await id("interrogate-R2").getByText("R2 · It breaks an existing caller, a retry or a restart").waitFor();
      await simulate("R1", "Reviewer: 2 findings with repro");
      await simulate("R2", "Reviewer: no findings");
      await waitStatus("repro", "Running");
      await id("interrogate-R1").getByText(/^\$ node repro\.js '' → TypeError/).waitFor();
      await simulate("repro", "Reproducer: verdicts");
      await waitStatus("repro", "Done");
      const v = id("interrogate-verdict");
      for (const t of ["Confirmed (1)", "Unconfirmed (could not run) (0)", "Dismissed (1)"]) await v.getByText(t, { exact: true }).waitFor({ timeout: 10000 });
      ok(!(await step("fix").count()), "a fix step exists");
      await shot("1440-interrogate");
    });

    await check("S5-8. Narrow screen: the arena comparison stacks and stays readable", async () => {
      await p.setViewportSize({ width: 420, height: 900 });
      await id(`pick-${arena}`).click();
      await id("arena-panel").waitFor();
      await shot("420-arena");
      await p.setViewportSize({ width: 1440, height: 1000 });
    });
  } finally {
    stop = false;
    await check("S5-9. No console errors", async () => ok(errors.length === 0, errors.join(" | ")));
    fs.writeFileSync(`${OUT}/step5-results.json`, JSON.stringify(results, null, 1));
    await b.close();
  }
  process.exit(results.every((r) => r.status === "passed") ? 0 : 1);
})();
