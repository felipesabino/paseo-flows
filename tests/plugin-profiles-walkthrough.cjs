// Profiles screen on fakes, against the real Paseo web client. Uses an isolated test daemon, never the live one:
//   paseo start --home /tmp/flows-render/home (port 6768, CORS http://localhost:8799), PASEO_FLOWS_DIR=/tmp/flows-render/flows
//   with a dry-run file, the plugin installed there from this checkout, and python3 tests/spa.py serving the app on 8799.
// Run: NODE_PATH=/tmp/pwtest/node_modules PASEO_STATE=/tmp/flows-render/state.json node tests/plugin-profiles-walkthrough.cjs
const { chromium } = require("playwright");
const fs = require("fs");

const APP = process.env.APP || "http://localhost:8799";
const STATE = process.env.PASEO_STATE || "/tmp/flows-render/state.json";
const OUT = process.env.OUT || "/tmp/flows-render/shots";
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
  await p.getByLabel("Flows", { exact: true }).first().click();
  await p.getByTestId("tab-profiles").click();
  const card = (id) => p.getByTestId(`profile-${id}`);
  const defaults = () => p.getByTestId("profiles-template-defaults").innerText();

  await check("1. Fixed-in-code, template defaults and what-you-can-change sections show", async () => {
    for (const t of ["profiles-fixed", "profiles-template-defaults", "profiles-changeable"]) await p.getByTestId(t).waitFor({ timeout: 10000 });
    ok(/judge@v1: Score each candidate/.test(await p.getByTestId("profiles-fixed").innerText()), "role prompt missing");
    ok(/arena@v1 · judge: challenger · access reports or isolatedWorktree or disposableTestCopy · now challenger/.test(await defaults()), await defaults());
    await p.screenshot({ path: `${OUT}/profiles-1440-top.png` });
  });

  await check("2. Edit shows the id as fixed and pickers for provider, model, role and access", async () => {
    await p.getByLabel("Edit profile analyst").click();
    const form = p.getByTestId("profile-form-update");
    await form.waitFor();
    ok(/Id analyst \(fixed\)/.test(await form.innerText()), "id not shown as fixed");
    for (const l of ["Provider claude", "Provider codex", "Model: provider default", "Role research", "Access reports", "Access webAndOwnReports"]) ok(await form.getByLabel(l, { exact: true }).count() === 1, `missing picker ${l}`);
    const inputs = await form.locator("input, textarea").count();
    ok(inputs === 2, `expected 2 text fields (name, instructions), found ${inputs}`);
    ok(/Arena candidates do not get them/.test(await form.innerText()), "instructions rule missing");
    await form.screenshot({ path: `${OUT}/profiles-1440-edit.png` });
  });

  await check("3. Saving new instructions creates v2", async () => {
    const form = p.getByTestId("profile-form-update");
    await form.getByTestId("profile-instructions").fill("Cite every source.");
    await form.getByTestId("profile-save-update").click();
    await card("analyst").getByText("Analyst · v2").waitFor({ timeout: 10000 });
    ok(/Instructions: Cite every source\./.test(await card("analyst").innerText()), "instructions not shown");
  });

  await check("4. Adding a profile with an existing id is refused with a message", async () => {
    await p.getByTestId("profile-add").click();
    const form = p.getByTestId("profile-form-add");
    await form.getByTestId("profile-new-id").fill("builder");
    await form.getByTestId("profile-name").fill("Builder two");
    await form.getByText(/already exists/).waitFor({ timeout: 5000 });
    ok(await form.getByTestId("profile-save-add").isDisabled().catch(() => true), "save not disabled");
    await p.getByLabel("Close new profile").click();
  });

  await check("5. Adding a new profile works and it is enabled", async () => {
    await p.getByTestId("profile-add").click();
    const form = p.getByTestId("profile-form-add");
    await form.getByTestId("profile-new-id").fill("auditor");
    await form.getByTestId("profile-name").fill("Auditor");
    await form.getByLabel("Access reports", { exact: true }).click();
    await form.getByTestId("profile-save-add").click();
    await card("auditor").waitFor({ timeout: 10000 });
    ok(/Id auditor \(fixed\) · Enabled/.test(await card("auditor").innerText()), await card("auditor").innerText());
  });

  await check("6. Disabling challenger moves the judge to a profile without web access", async () => {
    await p.getByLabel("Disable profile challenger").click();
    await card("challenger").getByText(/· Disabled/).waitFor({ timeout: 10000 });
    const judge = (await defaults()).split("\n").find((l) => l.includes("arena@v1 · judge"));
    const now = judge.split("now ")[1];
    ok(now && !["challenger", "analyst", "buyer"].includes(now), `judge now ${now}`);
    await p.getByTestId("profiles-template-defaults").screenshot({ path: `${OUT}/profiles-1440-disabled.png` });
  });

  await check("7. Enabling challenger restores the default", async () => {
    await p.getByLabel("Enable profile challenger").click();
    await card("challenger").getByText(/· Enabled/).waitFor({ timeout: 10000 });
    ok(/arena@v1 · judge: challenger · .* · now challenger/.test(await defaults()), await defaults());
  });

  await check("8. No console errors", async () => ok(errors.length === 0, errors.join(" | ")));

  fs.writeFileSync(`${OUT}/profiles-results.json`, JSON.stringify(results, null, 2));
  console.log(`${results.filter((r) => r.status === "passed").length} of ${results.length} passed`);
  await b.close();
})();
