// Drives prototypes/A-navigation.html in headless Chromium and checks the reviewer walkthrough.
// Run: NODE_PATH=/tmp/pwtest/node_modules node prototypes/tests/A-walkthrough.cjs
const pw = require("playwright");
const ENGINE = process.env.BROWSER || "chromium";
const path = require("path");
const assert = require("assert");

const FILE = "file://" + path.resolve(__dirname, "../A-navigation.html");
const SHOTS = path.resolve(__dirname, "../screenshots");
const TAG = (process.env.BROWSER || "chromium") === "chromium" ? "" : "-" + process.env.BROWSER;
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
    await page.goto(FILE);
    await page.waitForTimeout(150);
    return page;
  };
  const st = p => p.evaluate(() => { const s = window.__flows.state; return { flowId: s.flowId, sel: s.selected[s.flowId], vp: s.viewports[s.flowId], conv: !!s.conv }; });
  const shot = (p, n) => p.screenshot({ path: `${SHOTS}/A-r1-${n}${TAG}.png` });

  // ---------- desktop 1440x900: reviewer walkthrough ----------
  const p = await open({ width: 1440, height: 900 });
  await shot(p, "1440-start");

  await step("0. Opens on Synthesis with its blockers in the inspector", async () => {
    assert.match(await p.locator(".insp h2").innerText(), /Synthesis/);
    assert.match(await p.locator(".insp").innerText(), /WAITS ON[\s\S]*B2[\s\S]*B3/i);
  });

  await step("1. Banner says what blocks synthesis", async () => {
    const t = await p.locator(".why").innerText();
    assert.match(t, /Synthesis.*waiting on 2 steps/s); assert.match(t, /B2/); assert.match(t, /B3/); assert.match(t, /Needs you/);
  });

  let before;
  await step("2. Select B2, pan and zoom the canvas", async () => {
    await p.locator('.node[data-id="B2"]').click();
    const box = await p.locator("#canvas").boundingBox();
    await p.mouse.move(box.x + 40, box.y + box.height - 40); await p.mouse.down();
    await p.mouse.move(box.x + 140, box.y + box.height - 90, { steps: 5 }); await p.mouse.up();
    await p.locator('[data-key="zin"]').click();
    before = await st(p);
    assert.equal(before.sel, "B2");
    assert.ok(before.vp && before.vp.scale > 0);
    assert.match(await p.locator(".insp h2").innerText(), /B2/);
  });

  await step("3. Inbox shows 2 questions with workspace routing", async () => {
    assert.equal(await p.locator('[data-key="inbox"] .count').innerText(), "2");
    await p.locator('[data-key="inbox"]').click();
    const routes = await p.locator(".pop .inb .route").allInnerTexts();
    assert.equal(routes.length, 2);
    assert.match(routes[0], /french-data.*B3.*attempt 1.*ag_b3_51d2/s);
    assert.match(routes[1], /research-eu.*R3.*attempt 2/s);
    await shot(p, "1440-inbox");
  });

  await step("4. Open B3 question: recipient and workspace are pinned", async () => {
    await p.locator('[data-key="inb-open-in-1"]').click();
    const route = await p.locator(".conv-h .route").innerText();
    assert.match(route, /french-data/); assert.match(route, /B3 · attempt 1/); assert.match(route, /ag_b3_51d2/);
    assert.match(await p.locator(".conv .to").innerText(), /Answer goes to B3 · attempt 1 in french-data.*only/s);
    assert.match(await p.locator('[data-key="conv-close"]').innerText(), /Back to Research · B2/);
    assert.ok(await p.locator('[data-act="send"]').isDisabled());
    await shot(p, "1440-conversation");
  });

  await step("5. Answer reaches B3 only; EU R3 untouched", async () => {
    await p.locator("#convin").fill("Count them separately as low-price demand.");
    await p.locator('[data-act="send"]').click();
    const s = await p.evaluate(() => { const d = window.__flows.state.data; return { b3: d.flows["fl-research"].nodes.B3.status, r3: d.flows["fl-eu-pilot"].nodes.R3.status, r3msgs: d.transcripts["fl-eu-pilot/R3"].length, open: d.inbox.filter(i => !i.resolved).map(i => i.id) }; });
    assert.equal(s.b3, "queued"); // 3/3 slots busy in the fixture
    assert.equal(s.r3, "needs"); assert.equal(s.r3msgs, 2); assert.deepEqual(s.open, ["in-2"]);
    assert.match(await p.locator(".conv-b").innerText(), /Delivered to B3 · attempt 1 only/);
  });

  await step("6. Esc returns to the same B2 viewport and focus", async () => {
    await p.keyboard.press("Escape");
    const after = await st(p);
    assert.equal(after.conv, false); assert.equal(after.sel, "B2"); assert.deepEqual(after.vp, before.vp);
    const tr = await p.locator("#world").evaluate(w => w.style.transform);
    assert.match(tr, new RegExp(`translate\\(${before.vp.tx}px, ?${before.vp.ty}px\\)`));
    assert.equal(await p.evaluate(() => document.activeElement.dataset.key), "inbox");
    assert.equal(await p.locator('[data-key="inbox"] .count').innerText(), "1");
  });

  await step("7. Pipeline flow: no model active, lock holder and next check shown", async () => {
    await p.selectOption("#flowsel", "fl-pipeline");
    const t = await p.locator(".why").innerText();
    assert.match(t, /No model is active/); assert.match(t, /nightly-backfill #4821/); assert.match(t, /14:22/);
    await p.locator('.why [data-act="select"]').click();
    const insp = await p.locator(".insp").innerText();
    assert.match(insp, /Not reported by the lock service/); assert.match(insp, /None active/);
    await p.locator('[data-key="cap"]').click();
    const cap = await p.locator(".pop").innerText();
    assert.match(cap, /External waits \(no model slot\)/);
    await shot(p, "1440-pipeline");
    await p.keyboard.press("Escape");
  });

  await step("8. Return to research flow keeps its own viewport", async () => {
    await p.selectOption("#flowsel", "fl-research");
    const s = await st(p); assert.equal(s.sel, "B2"); assert.deepEqual(s.vp, before.vp);
  });

  await step("9. Focus branch dims unrelated steps, Show all restores", async () => {
    await p.locator('[data-key="tb-focus"]').click();
    await p.waitForTimeout(50);
    assert.ok(await p.locator('.node[data-id="B1"]').evaluate(e => e.classList.contains("dim")));
    assert.ok(!(await p.locator('.node[data-id="S"]').evaluate(e => e.classList.contains("dim"))));
    await shot(p, "1440-focus");
    await p.locator('[data-key="tb-focus"]').click();
    assert.equal(await p.locator(".node.dim").count(), 0);
  });

  await step("10. Collapse and expand a group", async () => {
    await p.locator('[data-key="tb-group"]').click();
    assert.equal(await p.locator('.node[data-id="B2"]').count(), 0);
    assert.equal(await p.locator('.node.k-group').count(), 1);
    await p.locator('[data-key="tb-group"]').click();
    assert.equal(await p.locator('.node[data-id="B2"]').count(), 1);
  });

  await step("11. List view in dependency order", async () => {
    await p.locator('[data-key="v-list"]').click();
    const rows = await p.locator(".lrow .t").allInnerTexts();
    assert.ok(rows.indexOf("Synthesis · reconcile B1–B3") > rows.findIndex(r => r.startsWith("B3")));
    await shot(p, "1440-list");
    await p.locator('.lrow[data-id="B3"]').click();
    await p.locator('[data-key="ins-focus"]').click();
    const focused = await p.locator(".lrow .t").allInnerTexts();
    assert.ok(!focused.some(r => r.startsWith("B1")) && focused.some(r => r.startsWith("Synthesis")), "list focus filter");
    await p.locator('[data-key="l-showall"]').click();
    assert.equal(await p.locator(".lrow").count(), rows.length);
    await p.locator('[data-key="v-graph"]').click();
  });

  await step("12. Large nested flow: 16 nodes, nested collapse", async () => {
    await p.selectOption("#flowsel", "fl-large");
    await p.waitForTimeout(80);
    assert.equal(await p.locator("#world .node, #world .struct").count(), 16);
    await shot(p, "1440-large");
    await p.locator('[data-key="g-g-fr"]').click();
    assert.equal(await p.locator('.node.k-group').count(), 1);
    await p.locator('[data-key="g-g-regions"]').click();
    assert.equal(await p.locator('.node.k-group').count(), 1);
    assert.match(await p.locator(".node.k-group").innerText(), /Regions/);
    await shot(p, "1440-large-collapsed");
  });

  await step("13. Keyboard: arrows pan the focused canvas, 0 fits", async () => {
    await p.locator("#canvas").focus();
    const a = (await st(p)).vp; await p.keyboard.press("ArrowLeft"); const b = (await st(p)).vp;
    assert.equal(b.tx - a.tx, 60);
    await p.keyboard.press("0");
  });

  await step("14. Tab order reaches product controls and graph nodes", async () => {
    await p.selectOption("#flowsel", "fl-research");
    await p.locator("#flowsel").focus();
    const keys = [];
    for (let i = 0; i < 14; i++) { await p.keyboard.press(ENGINE === "webkit" ? "Alt+Tab" : "Tab"); keys.push(await p.evaluate(() => document.activeElement.dataset.key || document.activeElement.tagName)); }
    for (const k of ["origin", "cap", "inbox", "v-graph", "fit", "canvas"]) assert.ok(keys.includes(k), `missing ${k} in ${keys}`);
    console.log("tab order:", keys.join(" → "));
  });

  await step("15. Origin conversation: message stays in main chat", async () => {
    await p.locator('[data-key="origin"]').click();
    await p.locator("#convin").fill("Also check Belgian buyers later.");
    await p.locator('[data-act="send"]').click();
    assert.match(await p.locator(".conv-b").innerText(), /Sent to the main chat only/);
    await p.locator('[data-key="conv-close"]').click();
    assert.equal(await p.evaluate(() => document.activeElement.dataset.key), "origin");
  });

  await step("16. Empty inbox scenario", async () => {
    await p.selectOption("#scenario", "empty");
    assert.equal(await p.locator('[data-key="inbox"] .count').innerText(), "0");
    await p.locator('[data-key="inbox"]').click();
    assert.match(await p.locator(".pop").innerText(), /Nothing needs you/);
    await shot(p, "1440-empty-inbox");
    await p.selectOption("#scenario", "default");
  });

  // ---------- 1024x768 ----------
  const m = await open({ width: 1024, height: 768 });
  await step("17. 1024x768 renders graph and inspector", async () => {
    assert.ok(await m.locator("#canvas").isVisible()); assert.ok(await m.locator(".insp").isVisible());
    await m.locator('[data-key="inbox"]').click();
    const pop = await m.locator(".pop").boundingBox(); assert.ok(pop.x >= 0 && pop.x + pop.width <= 1024);
    await m.keyboard.press("Escape");
    await m.screenshot({ path: `${SHOTS}/A-r1-1024${TAG}.png` });
  });

  // ---------- 390x844 narrow ----------
  const n = await open({ width: 390, height: 844 }, { isMobile: true, hasTouch: true });
  await step("18. Narrow: dependency list, Needs you filter, detail with Back", async () => {
    assert.equal(await n.locator("#canvas").count(), 0);
    await n.screenshot({ path: `${SHOTS}/A-r1-390-list${TAG}.png` });
    await n.locator('[data-key="nf-needs"]').click();
    assert.equal(await n.locator(".ncard").count(), 1);
    await n.locator('[data-key="nf-all"]').click();
    await n.locator("#ncards").evaluate(e => e.scrollTop = 200);
    await n.locator('[data-key="nc-S"]').scrollIntoViewIfNeeded();
    const was = await n.locator("#ncards").evaluate(e => e.scrollTop);
    assert.ok(was > 0, "list did not scroll");
    await n.locator('[data-key="nc-S"]').click();
    assert.ok(await n.locator(".ndetail").isVisible());
    await n.screenshot({ path: `${SHOTS}/A-r1-390-detail${TAG}.png` });
    await n.locator('[data-key="nback"]').click();
    assert.equal(await n.locator(".ndetail").count(), 0);
    const sc = await n.locator("#ncards").evaluate(e => e.scrollTop);
    assert.ok(Math.abs(sc - was) < 2, `scroll ${was} restored to ${sc}`);
    assert.equal(await n.evaluate(() => document.activeElement.dataset.key), "nc-S");
    const overflow = await n.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    assert.ok(!overflow, "horizontal overflow");
  });
  await step("18b. Narrow: Models popover stays on screen", async () => {
    await n.locator('[data-key="cap"]').click();
    const b = await n.locator(".pop").boundingBox();
    assert.ok(b.x >= 0 && b.x + b.width <= 390, `popover x ${b.x} w ${b.width}`);
    await n.keyboard.press("Escape");
  });

  await step("19. Narrow: answer B3 from Inbox", async () => {
    await n.locator('[data-key="inbox"]').click();
    await n.locator('[data-key="inb-open-in-1"]').click();
    assert.match(await n.locator(".conv .to").innerText(), /B3 · attempt 1 in french-data/);
    await n.screenshot({ path: `${SHOTS}/A-r1-390-conversation${TAG}.png` });
    await n.keyboard.press("Escape");
  });

  // ---------- 200% zoom of a 1440x900 window ----------
  const z = await open({ width: 720, height: 450 }, { deviceScaleFactor: 2 });
  await step("20. 200% zoom (720 CSS px) reflows to the list layout without overflow", async () => {
    assert.equal(await z.locator("#canvas").count(), 0);
    assert.ok(!(await z.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)));
    await z.screenshot({ path: `${SHOTS}/A-r1-zoom200${TAG}.png` });
  });

  await step("21. No console errors", async () => assert.deepEqual(errors, []));

  await browser.close();
  require("fs").writeFileSync(path.resolve(__dirname, `../screenshots/A-r1-results${TAG}.json`), JSON.stringify(results, null, 1));
  for (const r of results) console.log(r.status === "passed" ? "PASS" : "FAIL", r.name, r.message || "");
  process.exit(results.some(r => r.status === "failed") ? 1 : 0);
})();
