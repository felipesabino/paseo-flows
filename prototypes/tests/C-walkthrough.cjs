// Drives prototypes/C-operations.html through the Prototype C walkthrough.
// Run: NODE_PATH=/tmp/pwtest/node_modules [BROWSER=webkit] node prototypes/tests/C-walkthrough.cjs
const pw = require("playwright");
const path = require("path");
const fs = require("fs");
const assert = require("assert");
const ENGINE = process.env.BROWSER || "chromium";
const FILE = "file://" + path.resolve(__dirname, "../C-operations.html");
const SHOTS = path.resolve(__dirname, "../screenshots");
const TAG = ENGINE === "chromium" ? "" : "-" + ENGINE;
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push({ name, status: "passed" }); }
  catch (e) { results.push({ name, status: "failed", message: e.message.split("\n")[0] }); }
};

(async () => {
  const browser = await pw[ENGINE].launch();
  const errors = [];
  const open = async (viewport = { width: 1440, height: 900 }, opts = {}) => {
    const ctx = await browser.newContext({ viewport, acceptDownloads: true, ...opts });
    const page = await ctx.newPage();
    page.on("console", m => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(FILE); await page.waitForTimeout(150);
    return page;
  };
  const shot = (p, n) => p.screenshot({ path: `${SHOTS}/C-r1-${n}${TAG}.png` });
  const P = p => p.evaluate(() => window.__flows.state.data.flows["fl-release"]);
  const adv = async (p, m) => { const k = { 10: "tick", 30: "adv30", 60: "adv60" }[m]; await p.locator(`[data-key="${k}"]`).click(); };
  const sel = (p, id) => p.locator(`.node[data-id="${id}"]`).click();

  const p = await open();

  await step("1. Template picker lists four templates with pinned profile versions", async () => {
    await p.locator('[data-key="top-new"]').click();
    const t = await p.locator(".dlg").innerText();
    for (const k of ["Research", "Pipeline", "Arena", "Interrogate"]) assert.match(t, new RegExp(k));
    assert.match(t, /builder@v1/);
    await shot(p, "1440-templates");
    await p.keyboard.press("Escape");
  });

  await step("2. Start: build runs while another job holds the lock", async () => {
    await p.locator('[data-key="start-pipeline"]').click();
    await adv(p, 30);
    const f = await P(p);
    assert.equal(f.nodes.build.status, "running"); assert.equal(f.nodes.watch.status, "waiting");
    assert.equal(f.sim.lock.holder, "nightly-backfill #4821"); assert.ok(f.sim.checks >= 14);
    assert.match(await p.locator('[data-key="cap"]').innerText(), /1\/2/);
    await sel(p, "watch");
    const i = await p.locator(".insp").innerText();
    for (const k of ["Remote handle", "Last progress", "Last good check", "Next check", "Elapsed", "model active 0 min", "Session policy", "Next wake"]) assert.match(i, new RegExp(k));
    await shot(p, "1440-build-and-watch");
  });

  await step("3. Wait policy: Keep warm blocked for a 5-min cache, unverified for unknown TTL, budget cap", async () => {
    await p.locator('[data-key="h-policy"]').click();
    assert.ok(await p.locator('[data-key="pol-builder-warm"]').isDisabled());
    assert.match(await p.locator(".dlg").innerText(), /A 5-minute cache cannot stay warm with a 30-minute heartbeat/);
    await p.locator('[data-key="pol-reviewer-warm"]').click();
    assert.match(await p.locator(".dlg").innerText(), /Cache lifetime unknown: any saving from keeping it warm is unverified/);
    await p.locator('[data-key="pol-reviewer-checkpoint"]').click();
    await p.locator('[data-key="pol-lead-warm"]').click();
    for (let i = 0; i < 4; i++) await p.locator('[data-key="bud-minus"]').click();
    assert.equal((await P(p)).sim.budget.cap, 2);
    assert.match(await p.locator(".dlg").innerText(), /Billing effect is not shown/);
    await shot(p, "1440-wait-policy");
    await p.keyboard.press("Escape");
  });

  await step("4. Release gate: preview names environment and artifact; options to answer", async () => {
    await adv(p, 60);
    const f = await P(p);
    assert.equal(f.nodes.release.status, "needs"); assert.equal(f.nodes.watch.status, "done");
    await sel(p, "release");
    const i = await p.locator(".insp").innerText();
    assert.match(i, /eu-west production/); assert.match(i, /ghcr\.io\/example\/ingest@sha256:5c1e…a7/);
  });

  await step("5. Competing lock holder: deploy waits, queue position shown only when known, lock reacquired", async () => {
    await p.locator('[data-key="f-lock"]').click();
    await p.locator('[data-key="inbox"]').click();
    await p.locator('[data-key="r-in-release-o0"]').click();
    await p.locator('[data-key="inb-send-in-release"]').click();
    await p.keyboard.press("Escape");
    await adv(p, 10);
    let f = await P(p);
    assert.equal(f.nodes.deploy.status, "waiting"); assert.equal(f.sim.lock.holder, "hotfix-backfill #4830");
    await sel(p, "deploy");
    assert.match(await p.locator(".insp").innerText(), /Queue position\s+1 \(reported by the lock service\)/);
    assert.match(await p.locator(".why").innerText(), /hotfix-backfill #4830/);
    await shot(p, "1440-lock-contention");
    await adv(p, 30);
    f = await P(p);
    assert.ok(f.sim.events.some(e => /acquired eu-west lease/.test(e.text)));
    assert.equal(f.nodes.run.status, "done"); assert.equal(f.nodes.observe.status, "waiting");
    assert.match(f.nodes.run.activity, /same lease, no gap/);
  });

  await step("6. Lost telemetry: unknown is not success, checks back off", async () => {
    await p.locator('[data-key="f-tel"]').click();
    await adv(p, 10);
    let f = await P(p);
    assert.equal(f.nodes.observe.status, "unknown"); assert.ok(f.sim.backoff > 2); assert.ok(f.sim.failedChecks > 0);
    await sel(p, "observe");
    assert.match(await p.locator(".insp").innerText(), /unknown is not success/);
    await shot(p, "1440-telemetry-lost");
    await p.locator('[data-key="f-tel"]').click();
    await adv(p, 10);
    f = await P(p); assert.equal(f.nodes.observe.status, "waiting");
  });

  await step("7. Disconnect: last known state shown; reconnect reconciles without duplicates", async () => {
    await p.locator('[data-key="f-conn"]').click();
    const before = (await P(p)).sim.job.pct;
    await adv(p, 30);
    assert.match(await p.locator(".stale").first().innerText(), /Disconnected from the daemon/);
    assert.match(await p.locator('.node[data-id="observe"]').innerText(), new RegExp(`${Math.floor(before)}%`));
    await shot(p, "1440-disconnected");
    await p.locator('[data-key="f-conn"]').click();
    assert.match(await p.locator(".toast").innerText(), /events since .* reconciled\. 0 duplicate launches/);
    assert.ok((await P(p)).sim.job.pct > before);
  });

  await step("8. Pause stops launches, monitoring continues; reload restores state", async () => {
    await p.locator('[data-key="h-pause"]').click();
    const c0 = (await P(p)).sim.checks;
    await adv(p, 10);
    assert.ok((await P(p)).sim.checks > c0);
    await p.locator('[data-key="h-pause"]').click();
    const t0 = (await P(p)).sim.t;
    await p.reload(); await p.waitForTimeout(150);
    assert.equal((await P(p)).sim.t, t0);
    assert.match(await p.locator(".toast").innerText(), /Restored your saved state/);
  });

  await step("9. Export and import JSON", async () => {
    const [dl] = await Promise.all([p.waitForEvent("download"), p.locator('[data-key="exp"]').click()]);
    const file = path.join("/tmp/pwtest", "c-export.json"); await dl.saveAs(file);
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).format, "paseo-flows-prototype");
    await p.selectOption("#scenario", "pipeline");
    assert.equal((await P(p)).phase, "ready");
    await p.setInputFiles("#importfile", file); await p.waitForTimeout(150);
    assert.equal((await P(p)).phase, "running");
    assert.match(await p.locator(".toast").innerText(), /Imported/);
  });

  await step("10. Heartbeats: 30-min status pings stop at the budget; checks used no model", async () => {
    await p.locator('[data-key="h-policy"]').click();
    const t = await p.locator(".dlg").innerText();
    assert.match(t, /2 used/); assert.match(t, /budget used up, monitoring continues/);
    const f = await P(p);
    assert.equal(f.sim.sessions.lead.pings, 2); assert.ok(f.sim.checks > 40);
    await p.keyboard.press("Escape");
  });

  await step("11. Job completes, validation passes, one report; replayed event ignored", async () => {
    for (let i = 0; i < 3; i++) await adv(p, 60);
    let f = await P(p);
    assert.equal(f.nodes.report.status, "done"); assert.equal(f.phase, "finished");
    assert.ok(f.sim.t >= 240, `elapsed ${f.sim.t}`);
    await p.locator('[data-key="f-replay"]').click();
    f = await P(p);
    assert.equal(f.sim.applied.length, 1); assert.ok(f.sim.events.some(e => /duplicate event job\.completed .* ignored/.test(e.text)));
    assert.match(await p.locator(".headbtns").innerText(), /Elapsed 4 h/);
    await shot(p, "1440-finished");
  });

  // ---------- remote cancellation and failed validation on fresh pages ----------
  const toObserve = async (q, start = true) => { if (start) await q.locator('[data-key="start-pipeline"]').click(); await adv(q, 60); await adv(q, 30); await q.locator('[data-key="inbox"]').click(); await q.locator('[data-key="r-in-release-o0"]').click(); await q.locator('[data-key="inb-send-in-release"]').click(); await q.keyboard.press("Escape"); await adv(q, 10); await adv(q, 10); };
  await step("12. Cancel monitoring vs request remote cancellation", async () => {
    const q = await open();
    await toObserve(q);
    assert.equal((await P(q)).nodes.observe.status, "waiting");
    await q.locator('[data-key="h-monitor"]').click();
    assert.match(await q.locator(".headbtns").innerText(), /Monitoring off · remote jobs still run/);
    await q.locator('[data-key="h-monitor"]').click();
    await q.locator('[data-key="h-rcancel"]').click();
    assert.match(await q.locator(".dlg").innerText(), /different from Cancel monitoring/);
    await q.screenshot({ path: `${SHOTS}/C-r1-1440-remote-cancel${TAG}.png` });
    await q.locator('[data-key="d-rcancel"]').click();
    assert.equal((await P(q)).nodes.observe.status, "waiting");
    assert.match(await q.locator(".headbtns").innerText(), /not confirmed/);
    await adv(q, 10);
    const f = await P(q);
    assert.equal(f.nodes.observe.status, "cancelled"); assert.equal(f.nodes.validate.status, "cancelled");
  });

  await step("13. Failed validation quarantines output and asks with options", async () => {
    const q = await open();
    await q.locator('[data-key="start-pipeline"]').click();
    await q.locator('[data-key="f-val"]').click();
    await toObserve(q, false);
    for (let i = 0; i < 3; i++) await adv(q, 60);
    const f = await P(q);
    assert.equal(f.nodes.validate.status, "failed"); assert.notEqual(f.nodes.report.status, "done");
    await q.locator('[data-key="inbox"]').click();
    assert.equal(await q.locator('[data-key="r-in-validate-o0"]').count(), 1);
    await q.screenshot({ path: `${SHOTS}/C-r1-1440-validation-failed${TAG}.png` });
  });

  await step("14. Profile edit makes v2; the running seat keeps v1", async () => {
    await p.locator('[data-key="top-profiles"]').click();
    await p.selectOption('[data-key="pd-model"]', "Sonnet 5.5");
    await p.locator('[data-key="pd-save"]').click();
    assert.equal(await p.evaluate(() => window.__flows.state.data.profiles.builder.v), 2);
    await p.keyboard.press("Escape");
    await sel(p, "build");
    const i = await p.locator(".insp").innerText();
    assert.match(i, /builder@v1 · pinned for this run\. builder@v2 exists and applies to new runs only/);
    assert.match(i, /Opus 5\.5/);
  });

  await step("15. Arena: rubric, measured comparison, base and improvements, rerun", async () => {
    await p.locator('[data-key="top-new"]').click();
    await p.locator('[data-key="tpl-arena"]').click();
    await sel(p, "select");
    await p.locator('[data-key="ins-arena"]').click();
    const t = await p.locator(".dlg").innerText();
    assert.match(t, /Correctness \(mandatory, measured\)/); assert.match(t, /182 ms/); assert.match(t, /141 ms/); assert.match(t, /Weighted score/);
    await p.locator('[data-key="ar-imp-errors"]').click();
    await shot(p, "1440-arena");
    await p.locator('[data-key="ar-go"]').click();
    const f = await p.evaluate(() => window.__flows.state.data.flows["fl-arena"]);
    assert.deepEqual(f.arena.result.picks.sort(), ["errors", "stream"]);
    assert.match(f.nodes.verify.activity, /Same checks rerun: 48\/48 · 144 ms · 41 MB/);
  });

  await step("16. Interrogate: unreproduced issue cannot block as confirmed", async () => {
    await p.selectOption("#flowsel", "fl-interrogate");
    await sel(p, "verdict");
    const i = await p.locator(".insp").innerText();
    assert.match(i, /Confirmed \(1\)[\s\S]*Unverified \(1\)[\s\S]*Dismissed \(1\)/i);
    assert.match(i, /cannot block as a confirmed defect/);
    await p.locator('[data-key="fix-I-1"]').click();
    assert.match(await p.locator(".insp").innerText(), /Fix task drafted · needs your approval/);
    await shot(p, "1440-interrogate");
  });

  await step("17. Options instead of typing: follow-up suggestions and challenge replies", async () => {
    const q = await open();
    await q.selectOption("#scenario", "midrun");
    await sel(q, "B1");
    await q.locator('[data-key="ins-fork"]').click();
    await q.locator('[data-key="d-mode-follow"]').click();
    assert.ok(await q.locator('[data-key="d-followsend"]').isDisabled());
    await q.locator('[data-key="d-fs-1"]').click(); await q.locator('[data-key="d-fs-0"]').click();
    await q.screenshot({ path: `${SHOTS}/C-r1-1440-follow-options${TAG}.png` });
    await q.locator('[data-key="d-followsend"]').click();
    let b1 = await q.evaluate(() => window.__flows.state.data.transcripts["fl-research/B1"]);
    assert.ok(b1.some(m => m.who === "you" && m.text === "Show the primary source for each claim. Summarize what changed since your last report."));
    await q.locator('[data-key="h-merge"]').click();
    await q.locator('[data-key="m-F-B1-2-challenge"]').click();
    await q.locator('[data-key="m-F-B1-2-ch1"]').click();
    await q.locator('[data-key="m-F-B1-2-chnote"]').fill("Prefer a filing.");
    await q.screenshot({ path: `${SHOTS}/C-r1-1440-challenge-options${TAG}.png` });
    await q.locator('[data-key="m-send"]').click();
    b1 = await q.evaluate(() => window.__flows.state.data.transcripts["fl-research/B1"]);
    assert.ok(b1.some(m => m.who === "you" && /\[F-B1-2\].*Find a second independent source\. Prefer a filing\./.test(m.text)));
  });

  await step("18. Narrow 390: pipeline list, strip and inbox fit", async () => {
    const n = await open({ width: 390, height: 844 }, { isMobile: true, hasTouch: true });
    await n.locator('[data-key="start-pipeline"]').click();
    await adv(n, 60); await adv(n, 30);
    assert.equal(await n.locator("#canvas").count(), 0);
    assert.ok(await n.locator(".ncard").count() >= 9);
    await n.screenshot({ path: `${SHOTS}/C-r1-390-list${TAG}.png` });
    await n.locator('[data-key="inbox"]').click();
    const b = await n.locator(".pop").boundingBox(); assert.ok(b.x >= 0 && b.x + b.width <= 390);
    assert.ok(!(await n.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)));
  });

  await step("19. No console errors", async () => assert.deepEqual(errors, [], JSON.stringify(errors)));
  await browser.close();
  fs.writeFileSync(`${SHOTS}/C-r1-results${TAG}.json`, JSON.stringify(results, null, 1));
  for (const r of results) console.log(r.status === "passed" ? "PASS" : "FAIL", r.name, r.message || "");
  process.exit(results.some(r => r.status === "failed") ? 1 : 0);
})();
