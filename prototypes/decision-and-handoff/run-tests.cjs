// Runs prototypes/decision-and-handoff/test.html in headless Chromium and captures PNG snapshots of key states.
// Run: NODE_PATH=/tmp/pwtest/node_modules node prototypes/decision-and-handoff/run-tests.cjs
const { chromium } = require("playwright");
const fs = require("fs");
const http = require("http");
const path = require("path");

const DIR = __dirname;
const SHOTS = path.join(DIR, "snapshots");
fs.mkdirSync(SHOTS, { recursive: true });

function startServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const name = (req.url || "/").split("?")[0].replace(/^\/+/, "") || "index.html";
      const file = path.resolve(DIR, name);
      if (!file.startsWith(DIR) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { "Content-Type": file.endsWith(".html") ? "text/html; charset=utf-8" : "text/plain" });
      fs.createReadStream(file).pipe(res);
    });
    srv.listen(0, "127.0.0.1", () => resolve({ srv, url: `http://127.0.0.1:${srv.address().port}` }));
  });
}

(async () => {
  const { srv, url } = await startServer();
  const browser = await chromium.launch();
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));

  try {
    // 1. Run HTML UI test harness
    await page.goto(`${url}/test.html`);
    await page.waitForFunction(() => Boolean(window.__testReport), null, { timeout: 10000 });
    const report = await page.evaluate(() => window.__testReport);
    for (const r of report.results) console.log(r.status.toUpperCase(), r.name, r.message || "");
    if (report.failed > 0) { process.exitCode = 1; return; }

    // 2. Capture snapshots of each key state
    await page.goto(`${url}/index.html`);
    await page.waitForTimeout(100);

    // State 1: Plan preview with decision@v1 template
    await page.evaluate(() => { window.__protoReset(); window.__protoSetState({ tab: "plan", template: "decision" }); });
    await page.waitForTimeout(50);
    await page.screenshot({ path: path.join(SHOTS, "01-decision-template-plan.png") });

    // State 2: Flow screen + Inspector on accept seat with Next flow handoff card & Start next flow button
    await page.evaluate(() => { window.__protoReset(); window.__protoSetState({ tab: "flow", selectedNode: "accept" }); });
    await page.waitForTimeout(50);
    await page.screenshot({ path: path.join(SHOTS, "02-flow-next-handoff-and-inspector.png") });

    // State 3: Inbox decision gate with select options and docs/native-walkthrough.md link
    await page.evaluate(() => { window.__protoReset(); window.__protoSetState({ tab: "inbox", inboxPick: "Accept and ship" }); });
    await page.waitForTimeout(50);
    await page.screenshot({ path: path.join(SHOTS, "03-inbox-decision-gate.png") });

    // State 4: After choosing decision and clicking Start next flow (new flow running)
    await page.evaluate(() => { window.__protoReset(); window.answerDecisionGate("Accept and ship"); window.__startNextFlow(); });
    await page.waitForTimeout(50);
    await page.screenshot({ path: path.join(SHOTS, "04-next-flow-started.png") });

    // State 5: Inspector showing invalid flow-plan draft warning (Start button hidden)
    await page.evaluate(() => { window.__protoReset(); window.__protoSetState({ tab: "flow", selectedNode: "accept", invalidDraftMode: true }); });
    await page.waitForTimeout(50);
    await page.screenshot({ path: path.join(SHOTS, "05-inspector-invalid-draft.png") });

    if (errors.length) {
      console.error("Console/page errors:", errors);
      process.exitCode = 1;
      return;
    }
    console.log("Captured 5 PNG snapshots in", SHOTS);
  } finally {
    await browser.close();
    srv.close();
  }
})();
