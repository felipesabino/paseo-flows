// Step 1 client checks against the real Paseo web client (the bundle inside Paseo.app).
// Needs: the test-only proxy on 127.0.0.1:8798, the app bundle served on 127.0.0.1:8799, and a
// Playwright storage state with the daemon connected and only paseo-flows allowed (see docs/progress.md).
// Run: NODE_PATH=/tmp/pwtest/node_modules node tests/plugin-client-walkthrough.cjs
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const APP = "http://localhost:8799";
const STATE = process.env.PASEO_STATE || "/tmp/pwtest/paseo-state.json";
const OUT = path.join(__dirname, "../prototypes/screenshots");
const ORIGIN = process.env.ORIGIN_AGENT || "97c549db-04f0-42f8-abb7-7fc37af6a26f"; // archived probe agent: read-only target
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push({ name, status: "passed" }); console.log("PASS", name); }
  catch (e) { results.push({ name, status: "failed", message: String(e.message || e).slice(0, 300) }); console.log("FAIL", name, e.message); }
};
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, storageState: STATE });
  const p = await ctx.newPage();
  const errors = [];
  p.on("console", (m) => m.type() === "error" && !/localhost:6767/.test(m.text()) && errors.push(m.text().slice(0, 200)));
  await p.goto(APP, { waitUntil: "networkidle" });
  await p.waitForTimeout(3000);

  await check("1. Flows sidebar row opens the plugin screen", async () => {
    await p.getByLabel("Flows", { exact: true }).first().click();
    await p.getByText("Graph probe", { exact: true }).waitFor({ timeout: 10000 });
    ok(/plugin\/paseo-flows\/surface\/probe-graph/.test(p.url()), `url ${p.url()}`);
  });
  const screenUrl = p.url();

  await check("2. Graph shows 6 step cards with text status labels", async () => {
    const labels = await p.locator('[aria-label*=", "]').evaluateAll((es) => es.map((e) => e.getAttribute("aria-label")).filter((a) => /(Done|Running|Needs you|Waiting|Pending)$/.test(a)));
    ok(labels.length === 6, `found ${labels.length}: ${labels.join(" | ")}`);
    await p.screenshot({ path: `${OUT}/step1-client-1440-graph.png` });
  });

  await check("3. Edges are drawn between cards", async () => {
    const edges = await p.locator('[style*="height: 2px"]').count();
    ok(edges >= 7, `edges ${edges}`);
  });

  await check("4. Tab moves keyboard focus from card to card", async () => {
    await p.getByLabel("Main chat, Done").focus();
    const seen = [];
    for (let i = 0; i < 3; i++) { await p.keyboard.press("Tab"); seen.push(await p.evaluate(() => document.activeElement?.getAttribute("aria-label"))); }
    ok(seen.filter((s) => /, (Done|Running|Needs you|Waiting|Pending)$/.test(s || "")).length >= 2, `focus went to ${seen.join(" | ")}`);
    await p.screenshot({ path: `${OUT}/step1-client-1440-focus.png` });
  });

  await check("5. Daemon RPC answers from the plugin server", async () => {
    await p.getByText("Ping daemon RPC").click();
    await p.getByText(/RPC ok: \\d+ flows/).waitFor({ timeout: 10000 });
  });

  await check("6. Origin params reach the screen through openScreen (the path /flow uses)", async () => {
    await p.goto(screenUrl, { waitUntil: "networkidle" });
    await p.getByText("Simulate /flow (probe agent)").click();
    await p.getByText(new RegExp(`Origin: probe · claude · ${ORIGIN}`)).waitFor({ timeout: 10000 });
    console.log("  route with params:", p.url());
  });

  await check("7. Show origin chat embeds the origin conversation", async () => {
    await p.getByText("Show origin chat").click();
    await p.getByText("PING2", { exact: true }).first().waitFor({ timeout: 15000 });
    await p.screenshot({ path: `${OUT}/step1-client-1440-origin-chat.png` });
  });

  await check("8. Narrow window shows the dependency-ordered list", async () => {
    await p.setViewportSize({ width: 390, height: 844 });
    await p.goto(screenUrl, { waitUntil: "networkidle" });
    await p.getByText(/Compact layout: dependency-ordered list/).waitFor({ timeout: 10000 });
    await p.screenshot({ path: `${OUT}/step1-client-390-list.png` });
  });

  await check("9. No console errors from the plugin", async () => ok(errors.length === 0, errors.join(" | ")));

  fs.writeFileSync(`${OUT}/step1-client-results.json`, JSON.stringify(results, null, 1));
  await b.close();
  process.exit(results.every((r) => r.status === "passed") ? 0 : 1);
})();
