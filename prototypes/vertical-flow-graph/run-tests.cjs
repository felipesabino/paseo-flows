// Runs prototypes/vertical-flow-graph/test.html in headless Chromium and captures PNG snapshots of key states.
// Run: NODE_PATH=/tmp/pwtest/node_modules node prototypes/vertical-flow-graph/run-tests.cjs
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
    for (const r of report.results) {
      console.log(r.status.toUpperCase(), r.name, r.message || "");
    }
    if (report.failed > 0) {
      process.exitCode = 1;
      return;
    }

    // 2. Snapshot each key state of the prototype
    await page.goto(`${url}/index.html`);
    await page.waitForTimeout(100);

    // State 1: Wide desktop default (fan-out, join, fork beside source, selected card)
    await page.screenshot({ path: path.join(SHOTS, "01-wide-graph.png") });

    // State 2: Needs-you filter dimming non-matching cards
    await page.evaluate(() => window.__protoSetState({ needsOnly: true, selected: "B3" }));
    await page.waitForTimeout(50);
    await page.screenshot({ path: path.join(SHOTS, "02-needs-only-dim.png") });

    // State 3: Tight panel (360px) clamped to 132px node width with horizontal scroll
    await page.evaluate(() => window.__protoSetState({ needsOnly: false, panelOverride: "360", selected: "B2a" }));
    await page.waitForTimeout(50);
    await page.screenshot({ path: path.join(SHOTS, "03-tight-clamped-scroll.png") });

    // State 4: Compact StepList mode preserving usage line
    await page.evaluate(() => window.__protoSetState({ panelOverride: "auto", view: "list", selected: "B1" }));
    await page.waitForTimeout(50);
    await page.screenshot({ path: path.join(SHOTS, "04-list-mode.png") });

    if (errors.length) {
      console.error("Console/page errors:", errors);
      process.exitCode = 1;
      return;
    }
    console.log("Captured 4 PNG snapshots in", SHOTS);
  } finally {
    await browser.close();
    srv.close();
  }
})();
