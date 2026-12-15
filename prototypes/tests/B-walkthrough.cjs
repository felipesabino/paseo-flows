// Drives prototypes/B-research.html through the Prototype B walkthrough.
// Run: NODE_PATH=/tmp/pwtest/node_modules [BROWSER=webkit] node prototypes/tests/B-walkthrough.cjs
const pw = require("playwright");
const path = require("path");
const assert = require("assert");
const ENGINE = process.env.BROWSER || "chromium";
const FILE = "file://" + path.resolve(__dirname, "../B-research.html");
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
  const open = async (viewport, opts = {}) => {
    const page = await browser.newPage({ viewport, ...opts });
    page.on("console", m => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(FILE); await page.waitForTimeout(150);
    return page;
  };
  const shot = (p, n) => p.screenshot({ path: `${SHOTS}/B-r2-${n}${TAG}.png` });
  const st = (p, fn) => p.evaluate(fn);
  const flow = p => st(p, () => window.__flows.state.data.flows["fl-research"]);
  const tr = (p, k) => p.evaluate(k => window.__flows.state.data.transcripts[k] || [], k);
  const tick = async (p, n = 1) => { for (let i = 0; i < n; i++) await p.locator('[data-key="tick"]').click(); };

  const p = await open({ width: 1440, height: 900 });

  await step("1. Create the flow from Main chat's proposal", async () => {
    assert.match(await p.locator(".proposal").innerText(), /B1 international buyers.*B2 solo.*B3 actual requests/s);
    await p.locator('[data-key="create-flow"]').click();
    assert.equal((await flow(p)).phase, "plan");
    assert.match(await p.locator(".pkg").first().innerText(), /C1.*C2.*founder-notes\.md.*sha256/s);
    await shot(p, "1440-plan");
  });

  await step("2. Edit the brief, provider, remove and restore, second reviewer, concurrency", async () => {
    await p.locator('[data-key="p-B2-obj"]').fill("Identify solo data businesses. Count only revenue seen in filings.");
    await p.selectOption('[data-key="p-B3-provider"]', "claude");
    let f = await flow(p);
    assert.equal(f.nodes.B2.brief.objective, "Identify solo data businesses. Count only revenue seen in filings.");
    assert.equal(f.nodes.B3.provider, "claude"); assert.equal(f.nodes.B3.model, "Opus 5.5");
    await p.selectOption('[data-key="p-B3-provider"]', "codex");
    await p.locator('[data-key="p-B1-rm"]').click();
    assert.equal(await p.locator('.preview .node[data-id="B1"]').count(), 0);
    await p.locator('[data-key="p-B1-rm"]').click();
    assert.equal(await p.locator('.preview .node[data-id="B1"]').count(), 1);
    await p.locator('[data-key="p-addrev"]').click();
    assert.equal(await p.locator('.preview .node[data-id="R2"]').count(), 1);
    await p.locator('[data-key="p-max-plus"]').click(); assert.equal((await flow(p)).max, 3);
    await p.locator('[data-key="p-max-minus"]').click(); assert.equal((await flow(p)).max, 2);
    assert.match(await p.locator(".runbar").innerText(), /edited/);
  });

  await step("3. Save and apply a reusable preset", async () => {
    await p.locator('[data-key="p-preset"]').fill("Research · 3 branches + 2 reviewers");
    await p.locator('[data-key="p-save"]').click();
    assert.equal(await p.locator('[data-key="p-apply-0"]').count(), 1);
    await p.locator('[data-key="p-apply-0"]').click();
    assert.match(await p.locator(".toast").innerText(), /applied/);
  });

  await step("4. Run with capacity 2: two running, B3 queued", async () => {
    await p.locator('[data-key="p-run"]').click();
    const f = await flow(p);
    assert.equal(f.planRev, 1);
    assert.deepEqual(["B1", "B2", "B3"].map(i => f.nodes[i].status), ["running", "running", "queued"]);
    assert.match(await p.locator('[data-key="cap"]').innerText(), /2\/2/);
  });

  await step("5. Advance the clock: B1 reports, B3 starts then asks", async () => {
    await tick(p, 3);
    const f = await flow(p);
    assert.equal(f.nodes.B1.status, "done"); assert.equal(f.nodes.B3.status, "needs"); assert.equal(f.nodes.B2.rev, 1);
    assert.equal(await p.locator('[data-key="inbox"] .count').innerText(), "3");
    await shot(p, "1440-running");
  });

  await step("6. Reply to B3 from Inbox while B2 is selected: only B3 gets it", async () => {
    await p.locator('.node[data-id="B2"]').click();
    await p.locator('[data-key="inbox"]').click();
    const route = await p.locator(".pop .inb", { hasText: "ag_b3_51d2" }).locator(".route").innerText();
    assert.match(route, /french-data[\s\S]*B3[\s\S]*attempt 1[\s\S]*question v1/);
    assert.ok(await p.locator('[data-key="inb-send-in-B3-1"]').isDisabled());
    await p.locator('[data-key="r-in-B3-1-o1"]').click();
    await p.locator('[data-key="r-in-B3-1-o0"]').click(); // single choice: the second click replaces the first
    assert.equal(await p.locator('.pop [role=radio][aria-checked=true]').count(), 1);
    await p.locator('[data-key="r-in-B3-1-text"]').fill("Keep the university names in the report.");
    assert.match(await p.locator(".pop .inb", { hasText: "ag_b3_51d2" }).innerText(), /Sends “Count them separately as low-price demand\. Note: Keep the university names/);
    await shot(p, "1440-inbox-reply");
    await p.locator('[data-key="inb-send-in-B3-1"]').click();
    const b3 = await tr(p, "fl-research/B3"), b2 = await tr(p, "fl-research/B2"), r3 = await tr(p, "fl-eu-pilot/R3");
    assert.ok(b3.some(m => m.who === "you" && /low-price demand\. Note: Keep the university names/.test(m.text)));
    assert.ok(!b2.some(m => m.who === "you")); assert.equal(r3.length, 2);
    assert.equal(await st(p, () => window.__flows.state.selected["fl-research"]), "B2");
    assert.equal((await flow(p)).nodes.B3.status, "running");
  });

  await step("6b. Multi-select question plus free text only (EU R3)", async () => {
    await p.locator('[data-key="r-in-eu-o0"]').click();
    await p.locator('[data-key="r-in-eu-o1"]').click();
    assert.equal(await p.locator('.pop .inb', { hasText: "ag_r3_e7d3" }).locator('[role=checkbox][aria-checked=true]').count(), 2);
    await p.locator('[data-key="r-in-eu-o1"]').click();
    await p.locator('[data-key="r-in-eu-o0"]').click();
    await p.locator('[data-key="r-in-eu-text"]').fill("Only when a contract exists.");
    assert.match(await p.locator(".pop .inb", { hasText: "ag_r3_e7d3" }).innerText(), /Sends “Only when a contract exists\.”/);
    await p.locator('[data-key="r-in-eu-o0"]').click(); await p.locator('[data-key="r-in-eu-o2"]').click();
    assert.match(await p.locator(".pop .inb", { hasText: "ag_r3_e7d3" }).innerText(), /Selected: Paid research licences; Free research exports\. Note: Only when/);
  });

  await step("7. Replayed duplicate reply is rejected", async () => {
    await p.keyboard.press("Escape");
    await p.locator('[data-key="replay"]').click();
    assert.match(await p.locator(".toast").innerText(), /Rejected an outdated reply to B3/);
    const b3 = await tr(p, "fl-research/B3");
    assert.equal(b3.filter(m => m.who === "you").length, 1);
    assert.ok(b3.some(m => /Rejected/.test(m.text)));
  });

  await step("8. Main chat continues while workers run", async () => {
    await p.locator('[data-key="origin"]').click();
    await p.locator("#convin").fill("Meanwhile, draft the pilot landing page.");
    await p.locator('[data-key="conv-send"]').click();
    assert.match(await p.locator(".conv-b").innerText(), /Noted\. I'll keep this separate/);
    await p.keyboard.press("Escape");
    assert.equal((await flow(p)).nodes.B2.status, "running");
  });

  await step("9. Fork B2: choose evidence, preview handoff, change provider, child edges", async () => {
    await p.locator('.node[data-id="B2"]').click();
    await p.locator('[data-key="ins-fork"]').click();
    await p.locator('[data-key="d-ev-F-B2-2"]').uncheck();
    await p.selectOption('[data-key="d-c1-prov"]', "claude");
    const ho = await p.locator('[data-key="d-handoff"]').innerText();
    assert.match(ho, /To B2a.*Inherited evidence: F-B2-1@r1, F-B2-3@r1/s); assert.doesNotMatch(ho, /F-B2-2/);
    assert.match(ho, /To B2b \(Claude Code Opus 5\.5, new session\)/);
    await shot(p, "1440-fork");
    await p.locator('[data-key="d-mode-follow"]').click();
    assert.match(await p.locator(".dlg").innerText(), /Same session, full context kept/);
    await p.locator('[data-key="d-mode-fork"]').click();
    await p.locator('[data-key="d-fork"]').click();
    const f = await flow(p);
    assert.ok(f.nodes.B2a && f.nodes.B2b); assert.deepEqual(f.nodes.B2a.inherited, ["F-B2-1", "F-B2-3"]);
    assert.ok(f.edges.some(e => e[0] === "B2" && e[2] === "fork"));
    assert.equal(await p.locator("path.edge.fork").count(), 1);
    assert.equal(await p.locator('.node[data-id="B2a"]').count(), 1);
    await shot(p, "1440-forked");
  });

  await step("10. Follow up keeps the session and adds an attempt", async () => {
    await p.locator('.node[data-id="B1"]').click();
    await p.locator('[data-key="ins-fork"]').click();
    await p.locator('[data-key="d-mode-follow"]').click();
    await p.locator('[data-key="d-follow"]').fill("Name the two Swiss insurers if you can.");
    await p.locator('[data-key="d-followsend"]').click();
    const f = await flow(p);
    assert.equal(f.nodes.B1.attempt, 2); assert.equal(f.nodes.B1.agentId, "ag_b1_c41a");
  });

  await step("11. Add a constraint mid-run: preview, then Reassess with evidence kept", async () => {
    await p.locator('[data-key="h-constraint"]').click();
    await p.locator('[data-key="d-sug-0"]').click();
    const prev = await p.locator(".dlg").innerText();
    assert.match(prev, /F-B1-1/); assert.match(prev, /F-B1-3/); assert.match(prev, /Affected branches: B1, B2/);
    await shot(p, "1440-constraint");
    await p.locator('[data-key="d-cadd"]').click();
    const f = await flow(p);
    assert.equal(f.ctxRev, 2); assert.equal(f.findings["F-B1-1"].reassess, "C3"); assert.ok(f.findings["F-B1-1"].claim);
  });

  await step("12. Merge preview: duplicate source, conflict, per-finding decisions", async () => {
    await p.locator('[data-key="h-merge"]').click();
    const t = await p.locator(".dlg").innerText();
    assert.match(t, /Duplicate sources across branches/); assert.match(t, /Conflicts with F-B2-3/);
    assert.match(t, /Not in this merge: B3/);
    await p.locator('[data-key="m-F-B1-3-defer"]').click();
    await p.locator('[data-key="m-F-B2-2-reject"]').click();
    await p.locator('[data-key="m-F-B1-2-challenge"]').click();
    const out = await p.locator('[data-key="m-out"]').innerText();
    assert.match(out, /Deferred: 1\. Rejected: 1\. Challenged: 1 \(sent back to B1\)/);
    assert.doesNotMatch(out, /\[F-B1-3\]/);
    assert.match(out, /Disagreement kept open/);
    await shot(p, "1440-merge");
  });

  await step("13. A source changes before confirmation: stale preview blocks sending", async () => {
    await p.locator('[data-key="revise"]').click();
    assert.match(await p.locator(".stale").innerText(), /B1 r1 → r2/);
    assert.ok(await p.locator('[data-key="m-send"]').isDisabled());
    await shot(p, "1440-merge-stale");
    await p.locator('[data-key="m-refresh"]').click();
    assert.equal(await p.locator(".stale").count(), 0);
    assert.match(await p.locator(".dlg").innerText(), /One Swiss insurer bought/);
    assert.ok(!(await p.locator('[data-key="m-send"]').isDisabled()));
  });

  await step("14. Partial merge while B2 runs: one message in Main chat", async () => {
    await p.locator('[data-key="m-send"]').click();
    const o = await tr(p, "fl-research/origin");
    assert.equal(o.filter(m => m.who === "flow").length, 1);
    assert.equal((await flow(p)).nodes.B2.status, "running");
    assert.equal((await flow(p)).findings["F-B2-1"].delivered, 1);
  });

  await step("15. Drill into a citation from the delivered message", async () => {
    await p.locator('[data-key="origin"]').click();
    await p.locator('[data-key="cite-F-B2-1"]').click();
    assert.match(await p.locator(".citebox").innerText(), /14 solo businesses.*S-reuse/s);
    await shot(p, "1440-citation");
    await p.keyboard.press("Escape");
  });

  await step("16. Second merge omits delivered revisions, keeps deferred ones", async () => {
    await tick(p, 3);
    await p.locator('[data-key="h-merge"]').click();
    const t = await p.locator(".dlg").innerText();
    assert.doesNotMatch(t, /F-B2-1\b(?!\d)[\s\S]*14 solo businesses/);
    assert.match(t, /Deferred in merge 1/);
    assert.match(t, /already delivered are hidden/);
    await shot(p, "1440-merge2");
    await p.keyboard.press("Escape");
  });

  await step("17. Seat cost: API seat shows $, subscription seat shows tokens only", async () => {
    await p.locator('.node[data-id="B1"]').click();
    assert.match(await p.locator(".insp").innerText(), /\$\d+\.\d\d · reported by Codex \(API key\)/);
    await p.locator('.node[data-id="B2"]').click();
    const t = await p.locator(".insp").innerText();
    assert.match(t, /No per-call charge · Claude Code subscription/); assert.match(t, /cache reads/);
    assert.match(await p.locator(".headbtns").innerText(), /Cost so far: \$\d+\.\d\d API-reported/);
  });

  await step("18. A interactions still work: other flow, collapse, list", async () => {
    await p.selectOption("#flowsel", "fl-pipeline");
    assert.match(await p.locator(".why").innerText(), /No model is active/);
    await p.selectOption("#flowsel", "fl-large");
    await p.locator('[data-key="g-g-fr"]').click();
    assert.equal(await p.locator(".node.k-group").count(), 1);
    await p.locator('[data-key="v-list"]').click();
    assert.ok(await p.locator(".lrow").count() > 8);
    await p.locator('[data-key="v-graph"]').click();
  });

  // ---------- narrow ----------
  const n = await open({ width: 390, height: 844 }, { isMobile: true, hasTouch: true });
  await step("19. Narrow: mid-run list, inbox reply, merge dialog fits", async () => {
    await n.selectOption("#scenario", "midrun");
    assert.equal(await n.locator("#canvas").count(), 0);
    await n.locator('[data-key="nf-needs"]').click();
    assert.ok(await n.locator(".ncard").count() >= 2);
    await n.screenshot({ path: `${SHOTS}/B-r2-390-list${TAG}.png` });
    await n.locator('[data-key="inbox"]').click();
    await n.locator('[data-key="r-in-B3-1-text"]').fill("Separately.");
    await n.locator('[data-key="inb-send-in-B3-1"]').click();
    assert.equal(await n.evaluate(() => window.__flows.state.data.inbox.find(i => i.id === "in-B3-1").resolved), true);
    await n.keyboard.press("Escape");
    await n.locator('[data-key="h-merge"]').click();
    const b = await n.locator(".dlg").boundingBox();
    assert.ok(b.x >= 0 && b.x + b.width <= 390);
    await n.screenshot({ path: `${SHOTS}/B-r2-390-merge${TAG}.png` });
    assert.ok(!(await n.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)));
  });

  await step("19b. Answer from the conversation view with an option", async () => {
    const c = await open({ width: 1440, height: 900 });
    await c.selectOption("#scenario", "midrun");
    await c.locator('.node[data-id="B3"]').click();
    await c.locator('[data-key="ins-answer"]').click();
    await c.locator('[data-key="c-in-B3-1-o2"]').click();
    await c.screenshot({ path: `${SHOTS}/B-r2-1440-conv-options${TAG}.png` });
    await c.locator('[data-key="conv-send"]').click();
    const b3 = await c.evaluate(() => window.__flows.state.data.transcripts["fl-research/B3"]);
    assert.ok(b3.some(m => m.who === "you" && m.text === "Exclude them."));
  });

  await step("20. No console errors", async () => assert.deepEqual(errors, [], JSON.stringify(errors)));
  await browser.close();
  require("fs").writeFileSync(`${SHOTS}/B-r2-results${TAG}.json`, JSON.stringify(results, null, 1));
  for (const r of results) console.log(r.status === "passed" ? "PASS" : "FAIL", r.name, r.message || "");
  process.exit(results.some(r => r.status === "failed") ? 1 : 0);
})();
