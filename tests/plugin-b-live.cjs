// Step 3 LIVE walkthrough: real Paseo agents (no dry run), small models, at most 6 sessions in total.
// Stages run one at a time so the operator can count sessions and answer permission prompts between them:
//   node tests/plugin-b-live.cjs <stage>   with stage in: profiles, plan, launch, followup, answer, reload, fork, merge
// Needs the test-only proxy and app server (docs/progress.md), ~/.paseo-flows/dry-run absent, and
// ORIGIN_AGENT / SERVER_ID env for the scratch origin chat. Results merge into step3-live-results.json.
const { chromium } = require("playwright");
const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const APP = "http://localhost:8799";
const STATE = process.env.PASEO_STATE || "/tmp/pwtest/paseo-state.json";
const OUT = path.join(__dirname, "../prototypes/screenshots");
const RESULTS = `${OUT}/step3-live-results.json`;
const ORIGIN = process.env.ORIGIN_AGENT;
const SERVER = process.env.SERVER_ID;
const MODEL = process.env.SEAT_MODEL || "claude-haiku-5-5";
const GOAL = "Summarize the facts in this folder's files, one seat per file, then a join";
const MAX_SEATS = Number(process.env.MAX_SEATS || 3);
const stage = process.argv[2];

const results = fs.existsSync(RESULTS) ? JSON.parse(fs.readFileSync(RESULTS, "utf8")) : [];
let page;
const record = (r) => { const i = results.findIndex((x) => x.name === r.name); i >= 0 ? (results[i] = r) : results.push(r); };
const check = async (name, fn) => {
  try { const message = await fn(); record({ name, status: "passed", ...(message ? { message: String(message).slice(0, 400) } : {}) }); console.log("PASS", name, message ?? ""); return true; }
  catch (e) {
    record({ name, status: "failed", message: String(e.message || e).slice(0, 400) }); console.log("FAIL", name, e.message);
    await page?.screenshot({ path: `/tmp/pwtest/step3-live-fail-${name.split(" ")[0]}.png`, fullPage: true }).catch(() => {});
    return false;
  }
};
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const snapshotDb = (sql) => execSync(`sqlite3 -json ~/.paseo-flows/flows.db ${JSON.stringify(sql)}`, { encoding: "utf8" });

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 }, storageState: STATE });
  const p = await ctx.newPage();
  page = p;
  const errors = [];
  p.on("console", (m) => m.type() === "error" && !/localhost:6767/.test(m.text()) && errors.push(m.text().slice(0, 200)));
  p.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
  const id = (t) => p.locator(`[data-testid="${t}"]`);
  const shot = (n) => p.screenshot({ path: `${OUT}/step3-live-${n}.png`, fullPage: true });
  const step = (n) => id(`step-${n}`).first();
  const status = async (n) => (await step(n).getAttribute("aria-label")).split(", ").pop();
  const waitStatus = (n, s, timeout = 240000) => p.waitForFunction(([n, s]) => new RegExp(`, (${s})$`).test(document.querySelector(`[data-testid="step-${n}"]`)?.getAttribute("aria-label") ?? ""), [n, s], { timeout });
  const openFlows = async () => {
    await p.goto(APP, { waitUntil: "networkidle" });
    await p.waitForTimeout(3000);
    await p.getByLabel("Flows", { exact: true }).first().click();
    await id("tab-flow").waitFor({ timeout: 15000 });
  };
  const pickLatestFlow = async () => {
    const live = p.locator('[data-testid^="pick-flow-"]').last();
    await live.or(p.getByRole("button", { name: /^Finished \(/ })).first().waitFor({ timeout: 15000 });
    if (await live.count()) { await live.click(); return (await live.getAttribute("data-testid")).slice("pick-".length); }
    await p.getByRole("button", { name: /^Finished \(/ }).click(); // a flow whose steps all ended is listed under Finished
    const done = p.getByRole("radio", { name: /^flow-/ }).last();
    await done.click();
    return (await done.innerText()).match(/flow-[\w-]+/)[0];
  };

  try {
    if (stage === "profiles") {
      await openFlows();
      await check("setup. Every seat profile runs Claude Haiku (one save per profile)", async () => {
        ok(!(await p.getByText("Dry run: no agent is created.").count()), "the plugin is still in dry run");
        await id("tab-profiles").click();
        const ids = await p.locator('[data-testid^="profile-"]').evaluateAll((es) => es.map((e) => e.getAttribute("data-testid")).filter((t) => /^profile-[a-z]+$/.test(t)).map((t) => t.slice(8)));
        ok(ids.length >= 1, "no profiles");
        const out = [];
        for (const pid of ids) {
          const card = id(`profile-${pid}`);
          const v = Number((await card.innerText()).match(new RegExp(`${pid} · v(\\d+)`))[1]);
          await card.getByLabel(`Edit profile ${pid}`).click();
          await card.getByLabel("Provider").fill("claude");
          await card.getByLabel("Model (optional)").fill(MODEL);
          await card.getByRole("button", { name: `Save as v${v + 1}` }).click();
          await card.getByText(`${pid} · v${v + 1}`).waitFor({ timeout: 10000 });
          ok((await card.innerText()).includes(`claude ${MODEL}`), `${pid} does not show claude ${MODEL}`);
          out.push(`${pid}@v${v + 1}`);
        }
        await shot("profiles");
        return out.join(", ");
      });
    }

    if (stage === "plan") {
      await check("a1. /flow in the origin chat opens Flows with a draft", async () => {
        await p.goto(`${APP}/h/${SERVER}/agent/${ORIGIN}`, { waitUntil: "networkidle" });
        await p.waitForTimeout(3000);
        const box = p.getByPlaceholder(/Message the agent/).first();
        await box.click();
        await box.fill(`/flow ${GOAL}`);
        await p.waitForTimeout(800);
        await shot("slash");
        await box.press("Enter");
        await p.waitForTimeout(1500);
        if (!/surface\/flows/.test(p.url())) { await box.press("Enter").catch(() => {}); } // first Enter may only pick the command
        await p.waitForURL(/surface\/flows/, { timeout: 20000 });
        return p.url();
      });
      await check("a2. The origin proposes a plan; the draft is parsed to proposed", async () => {
        await id("plan-preview").waitFor({ timeout: 300000 });
        await shot("plan");
        return (await id("plan-preview").innerText()).replace(/\s+/g, " ").slice(0, 400);
      });
    }

    if (stage === "launch") {
      await openFlows();
      await check(`a3. Plan trimmed to <= ${MAX_SEATS} seats on Haiku and launched`, async () => {
        const draft = p.locator('[data-testid^="pick-draft-"]').last();
        await draft.click();
        await id("plan-preview").waitFor({ timeout: 15000 });
        const seats = await p.locator('[data-testid^="plan-seat-"]').evaluateAll((es) => es.map((e) => e.getAttribute("data-testid").slice("plan-seat-".length)));
        for (const s of seats.slice(MAX_SEATS)) await p.getByLabel(`Remove ${s}`).click();
        const kept = seats.slice(0, MAX_SEATS);
        for (const s of kept) await p.getByLabel(`${s} profile analyst`).click();
        for (let i = 0; i < 8 && !(await p.getByText("No branch will queue.").count()); i++) await p.getByLabel("More seats at once").click();
        await shot("plan-trimmed");
        await p.getByRole("button", { name: "Launch", exact: true }).click();
        await p.locator('[data-testid^="pick-flow-"]').first().waitFor({ timeout: 15000 });
        return `seats proposed ${seats.join(",")}; launched ${kept.join(",")}`;
      });
      await check("b1. Seats start running", async () => {
        const fid = await pickLatestFlow();
        for (const s of (process.env.SEATS || "").split(",").filter(Boolean)) await waitStatus(s, "Running|Done|Needs you|Failed", 60000);
        await shot("running");
        return fid;
      });
    }

    if (stage === "status") {
      await openFlows();
      const fid = await pickLatestFlow();
      const labels = await p.locator('[data-testid^="step-"]').evaluateAll((es) => es.map((e) => e.getAttribute("aria-label")));
      console.log(fid, labels);
      await shot(process.env.SHOT || "status");
    }

    if (stage === "followup") {
      const seat = process.env.SEAT;
      await openFlows();
      await pickLatestFlow();
      await check(`b2. Follow up ${seat} ${process.env.FOLLOW_TEXT ? "with typed text" : "with an option"}: attempt #2 via send on the same agent`, async () => {
        await step(seat).click();
        await p.getByRole("button", { name: "Follow up", exact: true }).click();
        const own = process.env.FOLLOW_TEXT; // a typed message instead of a suggested option
        if (own) await id("followup-text").locator("textarea").first().or(id("followup-text")).first().fill(own);
        else await p.getByRole("radio", { name: "Show the primary source for each claim." }).click();
        await p.getByRole("button", { name: `Send to ${seat}` }).click();
        await p.getByText(own ? /#2 via send .* sent "/ : /#2 via send .* sent "Show the primary source/).waitFor({ timeout: 20000 });
        const t = await id("inspector").innerText();
        const ids = [...t.matchAll(/#\d via \w+ · \S+ · agent (\S+)/g)].map((m) => m[1]);
        ok(ids.length >= 2 && ids.every((x) => x === ids[0]), `attempt agents differ: ${ids.join(", ")}`);
        await shot("followup");
        return `agent ${ids[0]} for ${ids.length} attempts`;
      });
    }

    if (stage === "answer") {
      await openFlows();
      const fid = await pickLatestFlow();
      await check("c1. Answer the inbox question with an option", async () => {
        await id("tab-inbox").click();
        const card = p.locator(`[data-testid^="inbox-${fid}-"]`).first();
        await card.waitFor({ timeout: 15000 });
        await card.getByRole("radio").first().click();
        await shot("inbox-answer");
        await card.getByRole("button", { name: /^Send to / }).click();
        await card.waitFor({ state: "detached", timeout: 20000 });
      });
    }

    if (stage === "reload") {
      await openFlows();
      await pickLatestFlow();
      await check("d1. Browser reload mid-run restores the flow", async () => {
        const before = await p.locator('[data-testid^="step-"]').count();
        await p.reload({ waitUntil: "networkidle" });
        await p.waitForTimeout(3000);
        await pickLatestFlow().catch(async () => { await p.getByLabel("Flows", { exact: true }).first().click(); await pickLatestFlow(); });
        const after = await p.locator('[data-testid^="step-"]').count();
        ok(after === before && after > 0, `steps before ${before}, after ${after}`);
        return `${after} steps shown after reload`;
      });
      await check("d2. paseo plugin reload mid-run: the screen reconnects", async () => {
        execSync("paseo plugin reload paseo-flows", { stdio: "ignore" });
        await p.waitForTimeout(8000);
        await p.reload({ waitUntil: "networkidle" });
        await p.waitForTimeout(3000);
        await p.getByLabel("Flows", { exact: true }).first().click().catch(() => {});
        await pickLatestFlow();
        await shot("after-plugin-reload");
      });
    }

    if (stage === "fork") {
      const seat = process.env.SEAT;
      await openFlows();
      await pickLatestFlow();
      await check(`c2. Fork ${seat} into a new seat`, async () => {
        await step(seat).click();
        await p.getByRole("button", { name: "Fork", exact: true }).click();
        await p.getByRole("button", { name: new RegExp(`^Fork into ${seat}a$`) }).click();
        await step(`${seat}a`).waitFor({ timeout: 20000 });
        await shot("forked");
      });
    }

    if (stage === "merge") {
      await openFlows();
      const fid = await pickLatestFlow();
      await check("e1. Review merge with Accept defaults and Send; the receipt shows", async () => {
        await id("review-merge").click();
        await id("merge-panel").waitFor({ timeout: 20000 });
        await shot("merge");
        await p.getByRole("button", { name: "Send merge" }).click();
        await id("merge-receipt").waitFor({ timeout: 60000 });
        await shot("merge-receipt");
        return (await id("merge-receipt").innerText()).replace(/\s+/g, " ");
      });
      console.log("flow", fid);
    }
  } finally {
    record({ name: `console errors (${stage})`, status: errors.length ? "failed" : "passed", ...(errors.length ? { message: errors.join(" | ").slice(0, 400) } : {}) });
    fs.writeFileSync(RESULTS, JSON.stringify(results, null, 1));
    await b.close();
  }
})();
