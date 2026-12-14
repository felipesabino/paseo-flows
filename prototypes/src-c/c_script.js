"use strict";
/* ============================== FIXTURES ==============================
   Everything here is SIMULATED: names, providers, IDs, times, tokens and costs. */
const WORKSPACES = {
  "ws-french-data": { name: "french-data", project: "Data market", color: "#8ab4ff" },
  "ws-research-eu": { name: "research-eu", project: "Data market", color: "#f5a3c7" },
  "ws-tesselo-ingest": { name: "tesselo-ingest", project: "Tesselo", color: "#9be2b0" },
};
const PROVIDERS = { claude: "Claude Code", codex: "Codex", origin: "Origin agent", adapter: "External adapter" };
const MODELS = { claude: ["Opus 5.5", "Sonnet 5.5"], codex: ["gpt-5.3", "gpt-5.3-mini"] };
const PROFILES = ["buyer", "analyst", "challenger", "verifier"];
// How each provider bills in this simulation. "api": the provider reports a charge per call. "subscription": no per-call charge exists.
const BILLING = { claude: "subscription", codex: "api" };
const SOURCES = {
  "S-cad": "cadastre-reseller.fr/clients", "S-dvf": "data.gouv.fr/dvf (DVF portal)", "S-sirene": "forum.sirene.fr thread 4417",
  "S-reuse": "data.gouv.fr/reuses (reuse statistics)", "S-infogreffe": "infogreffe.fr filings", "S-ih": "indiehackers.com interviews",
  "S-tenders": "boamp.fr public tenders", "S-licence": "DVF licence terms (etalab)",
};
// Findings each seat publishes. "checkpoint" comes mid-run, "final" at the end, "revise" from the demo toolbar.
const FINDINGS = {
  B1: {
    final: [
      { id: "F-B1-1", claim: "Two Swiss insurers buy cadastral enrichments every year.", sources: ["S-cad"], limits: "The reseller cites invoices. Nobody has seen them.", tags: ["nonEU"], conflict: "F-B2-3" },
      { id: "F-B1-2", claim: "German proptech firms license DVF transaction data.", sources: ["S-dvf"], limits: "3 firms. Prices are not public.", tags: [] },
      { id: "F-B1-3", claim: "US hedge funds ask for SIRENE firmographic history.", sources: ["S-sirene"], limits: "Forum requests only. No purchase seen.", tags: ["nonEU"] },
    ],
    revise: [{ id: "F-B1-1", claim: "One Swiss insurer bought cadastral enrichments in 2025.", sources: ["S-cad"], limits: "The reseller page changed at 14:02. The second insurer is gone.", tags: ["nonEU"], conflict: "F-B2-3" }],
  },
  B2: {
    checkpoint: [
      { id: "F-B2-1", claim: "14 solo businesses resell French open data.", sources: ["S-reuse", "S-dvf"], limits: "Listed on reuse pages. Some may be inactive.", tags: [] },
      { id: "F-B2-2", claim: "3 of the 14 show verified revenue in public filings.", sources: ["S-infogreffe"], limits: "Filings lag by one year.", tags: [] },
      { id: "F-B2-3", claim: "No buyer confirms the resellers' claims of recurring insurer clients.", sources: ["S-cad", "S-ih"], limits: "Absence of evidence, not proof.", tags: ["nonEU"], conflict: "F-B1-1" },
    ],
    final: [
      { id: "F-B2-2", claim: "4 of the 14 show verified revenue in public filings.", sources: ["S-infogreffe"], limits: "Filings lag by one year.", tags: [] },
      { id: "F-B2-4", claim: "Median verified revenue is €2.1k per month.", sources: ["S-infogreffe"], limits: "Based on 4 companies.", tags: [] },
    ],
  },
  B3: {
    final: [
      { id: "F-B3-1", claim: "11 concrete data requests found. 3 are academic, counted separately as low-price demand.", sources: ["S-reuse", "S-tenders"], limits: "Forums and tenders only.", tags: ["academic"] },
      { id: "F-B3-2", claim: "No public tender shows a recurring purchase by an insurer.", sources: ["S-tenders"], limits: "Private deals do not appear in tenders.", tags: ["nonEU"], conflict: "F-B1-1" },
    ],
  },
  B2a: { final: [{ id: "F-B2a-1", claim: "Most solo resellers win buyers through reuse pages and search.", sources: ["S-reuse", "S-ih"], limits: "From 9 founder interviews.", tags: [] }] },
  B2b: { final: [{ id: "F-B2b-1", claim: "The DVF licence forbids re-identification. This blocks 2 of the 14 business models in France.", sources: ["S-licence"], limits: "Legal reading, not legal advice.", tags: [] }] },
};
const CONSTRAINT_SUGGESTIONS = [
  { text: "Exclude buyers outside the EU", tag: "nonEU" },
  { text: "Academic requests do not count as demand", tag: "academic" },
];
const FORK_PRESETS = {
  B2: [{ id: "B2a", title: "B2a · Acquisition channels of solo resellers", provider: "claude", model: "Sonnet 5.5", profile: "analyst" },
       { id: "B2b", title: "B2b · French applicability (licences, GDPR)", provider: "codex", model: "gpt-5.3", profile: "analyst" }],
};
const seat = (id, title, provider, model, profile, objective, sim) => ({
  kind: "task", title, status: "draft", role: profile, provider, model, profile, attempt: 0, agentId: null,
  brief: { objective, done: "A sourced report exists. Every finding cites a source and names its limits. No evidence is a valid result." },
  sim, usage: { tin: 0, tout: 0, cache: 0, min: 0, usd: 0 }, rev: 0, lastChange: 14 * 60 + 19, activity: "Draft", next: "Starts when you run the plan",
});
function researchFlow() {
  return {
    workspace: "ws-french-data", title: "Research · buyers of French data", started: null, phase: "proposal", planRev: 0, ctxRev: 1, max: 2, edited: false,
    origin: { agentId: "ag_main_7f3c", name: "Main chat", provider: "claude", model: "Opus 5.5", state: "idle" },
    goal: "Find who actually buys French public data products, with independent evidence.",
    completion: "All three branches report. You review a merge preview. One reconciled reply reaches Main chat.",
    constraints: [{ id: "C1", text: "The founder can spend at most 10 h per week.", rev: 1 }, { id: "C2", text: "Products must use French public-sector data.", rev: 1 }],
    files: [{ path: "docs/founder-notes.md", digest: "sha256:3be1…a90c" }, { path: "data/requests.csv", digest: "sha256:77d0…1f42" }],
    nodes: {
      origin: { kind: "origin", title: "Main chat · proposal at 14:19", status: "done", lastChange: 14 * 60 + 19, provider: "claude", agentId: "ag_main_7f3c" },
      plan: { kind: "task", title: "Plan · 3 research branches", status: "draft", role: "lead", provider: "origin", model: "Opus 5.5", lastChange: 14 * 60 + 19, activity: "Draft from Main chat's proposal", next: "Run freezes the plan", usage: null },
      fork: { kind: "fork", title: "Fork · research branches" },
      B1: seat("B1", "B1 · International buyers of French data", "codex", "gpt-5.3", "buyer", "Find organisations outside France that buy French public data. Separate verified purchases from claims.", { work: 20 }),
      B2: seat("B2", "B2 · Solo data businesses", "claude", "Opus 5.5", "analyst", "Identify solo data businesses. Separate verified purchasing evidence from founder claims.", { work: 60, checkpointAt: 20 }),
      B3: seat("B3", "B3 · Actual requests and purchasing budgets", "codex", "gpt-5.3", "buyer", "Collect concrete data requests and stated budgets from forums and tenders.", { work: 30, askAt: 10 }),
      join: { kind: "join", title: "Join · all branches required" },
      R1: seat("R1", "Review · challenge the findings", "codex", "gpt-5.3", "challenger", "Try to refute each accepted finding. Report what you cannot reproduce.", { work: 20 }),
      M: { kind: "gate", title: "Merge preview · you choose", status: "pending", lastChange: 14 * 60 + 19, activity: "Opens when findings are ready", next: "Review merge" },
      D: { kind: "delivery", title: "Reply to Main chat", status: "pending", lastChange: 14 * 60 + 19, activity: "No merge delivered yet", next: "After your merge review" },
    },
    edges: [["origin", "plan"], ["plan", "fork"], ["fork", "B1"], ["fork", "B2"], ["fork", "B3"], ["B1", "join"], ["B2", "join"], ["B3", "join"], ["join", "R1"], ["R1", "M"], ["M", "D"]],
    groups: { "g-branches": { label: "Research branches", members: ["B1", "B2", "B3"] } },
    findings: {}, merges: [], mergeSeq: 0,
  };
}
const T = (title, extra) => ({ kind: "task", title, usage: null, ...extra });
const U = (tin, tout, cache, min, usd = 0) => ({ tin, tout, cache, min, usd });
function staticFlows() {
  return {
    "fl-large": {
      workspace: "ws-french-data", title: "EU data market scan (nested)", started: 12 * 60 + 40, phase: "running", planRev: 1, ctxRev: 1, max: 2,
      origin: { agentId: "ag_main_7f3c", name: "Main chat", provider: "claude", model: "Opus 5.5", state: "idle" },
      nodes: {
        origin: { kind: "origin", title: "Main chat · scan requested", status: "done", lastChange: 12 * 60 + 40, provider: "claude", agentId: "ag_main_7f3c" },
        plan: T("Plan · 3 regions, 2 nested splits", { status: "done", role: "lead", provider: "origin", model: "Opus 5.5", lastChange: 12 * 60 + 42, activity: "Plan r1 frozen", next: "—" }),
        fork: { kind: "fork", title: "Fork · regions" },
        fFR: { kind: "fork", title: "Fork · France" },
        FRb: T("FR · Buyers", { status: "done", role: "buyer", provider: "codex", model: "gpt-5.3", attempt: 1, agentId: "ag_frb_220c", lastChange: 13 * 60 + 31, activity: "Report delivered · 5 findings", next: "Waiting for FR join", usage: U(212000, 14100, 540000, 41, 1.62) }),
        FRs: T("FR · Sellers and resellers", { status: "running", holdsSlot: true, role: "analyst", provider: "claude", model: "Sonnet 5.5", attempt: 2, agentId: "ag_frs_77b1", lastChange: 13 * 60 + 15, activity: "Attempt 2 · comparing 3 reseller price lists", next: "Report", usage: U(388000, 22000, 1210000, 66) }),
        jFR: { kind: "join", title: "Join · France" },
        fDE: { kind: "fork", title: "Fork · Germany" },
        DEb: T("DE · Buyers", { status: "done", role: "buyer", provider: "codex", model: "gpt-5.3", attempt: 1, agentId: "ag_deb_0a9f", lastChange: 13 * 60 + 48, activity: "Report delivered · 4 findings", next: "Waiting for DE join", usage: U(176000, 11800, 402000, 35, 1.31) }),
        DEr: T("DE · Regulatory constraints on resale of public-sector geospatial data under the Data Governance Act and national open-data law", { status: "running", holdsSlot: true, role: "analyst", provider: "claude", model: "Opus 5.5", attempt: 1, agentId: "ag_der_3c55", lastChange: 13 * 60 + 19, activity: "Checking §§ 5–7 DGA against the Länder rules", next: "Report", usage: U(501000, 31000, 1650000, 72) }),
        jDE: { kind: "join", title: "Join · Germany" },
        NL: T("NL · Buyers and sellers", { status: "queued", role: "buyer", provider: "codex", model: "gpt-5.3", attempt: 0, lastChange: 13 * 60 + 50, activity: "Queued · both slots of this flow in use", next: "Starts when a slot frees (position 1)" }),
        join: { kind: "join", title: "Join · all regions" },
        S: T("Synthesis · EU market map", { status: "pending", role: "lead", provider: "origin", model: "Opus 5.5", lastChange: 12 * 60 + 42, activity: "Not started", next: "Starts when all regions report" }),
        R: T("Review · challenge synthesis", { status: "pending", role: "challenger", provider: "codex", model: "gpt-5.3", lastChange: 12 * 60 + 42, activity: "Not started", next: "After synthesis" }),
        D: { kind: "delivery", title: "Reply to Main chat (preview first)", status: "pending", lastChange: 12 * 60 + 42, activity: "Waiting", next: "Merge preview" },
      },
      edges: [["origin", "plan"], ["plan", "fork"], ["fork", "fFR"], ["fork", "fDE"], ["fork", "NL"], ["fFR", "FRb"], ["fFR", "FRs"], ["FRb", "jFR"], ["FRs", "jFR"], ["fDE", "DEb"], ["fDE", "DEr"], ["DEb", "jDE"], ["DEr", "jDE"], ["jFR", "join"], ["jDE", "join"], ["NL", "join"], ["join", "S"], ["S", "R"], ["R", "D"]],
      groups: {
        "g-regions": { label: "Regions", members: ["fFR", "FRb", "FRs", "jFR", "fDE", "DEb", "DEr", "jDE", "NL"] },
        "g-fr": { label: "France", members: ["fFR", "FRb", "FRs", "jFR"] },
        "g-de": { label: "Germany", members: ["fDE", "DEb", "DEr", "jDE"] },
      },
      findings: {}, merges: [],
    },
    "fl-pipeline": {
      workspace: "ws-tesselo-ingest", title: "Pipeline · ingest v2.3 release", started: 11 * 60 + 10, phase: "running", planRev: 1, ctxRev: 1, max: 1,
      origin: { agentId: "ag_ops_12aa", name: "Ops chat", provider: "claude", model: "Opus 5.5", state: "idle" },
      nodes: {
        origin: { kind: "origin", title: "Ops chat · release v2.3", status: "done", lastChange: 11 * 60 + 10, provider: "claude", agentId: "ag_ops_12aa" },
        build: T("Build · ingest v2.3", { status: "done", role: "builder", provider: "claude", model: "Opus 5.5", attempt: 1, agentId: "ag_bld_5f10", lastChange: 12 * 60 + 2, activity: "Commit 4e1c9a2 · image digest sha256:91af…", next: "—", usage: U(640000, 48000, 2100000, 52) }),
        test: T("Tests · local suite", { status: "done", role: "adapter", provider: "adapter", lastChange: 12 * 60 + 14, activity: "312 passed, 0 failed", next: "—" }),
        review: T("Review · challenger", { status: "done", role: "challenger", provider: "codex", model: "gpt-5.3", attempt: 1, agentId: "ag_rev_88c2", lastChange: 12 * 60 + 40, activity: "Approved · 2 nits deferred", next: "—", usage: U(158000, 9200, 300000, 24, 1.08) }),
        watch: T("Watch · current production job", { status: "done", role: "adapter", provider: "adapter", lastChange: 13 * 60 + 58, activity: "Job #4790 finished OK", next: "—" }),
        release: T("Release gate · you authorized v2.3", { status: "done", role: "gate", provider: "adapter", lastChange: 13 * 60 + 59, activity: "Authorized for eu-west · digest sha256:91af…", next: "—" }),
        deploy: T("Deploy · waiting for eu-west lock", { status: "waiting", role: "adapter", provider: "adapter", lastChange: 14 * 60 + 18, activity: "Lock held by nightly-backfill #4821 (another team)", next: "Check again at 14:22",
          wait: { condition: "eu-west ingest lease is free", holder: "nightly-backfill #4821 (data-platform team)", queue: null, lastCheck: 14 * 60 + 18, nextCheck: 14 * 60 + 22, every: "2 min", policy: "Checkpoint (model slot released)", since: 14 * 60 } }),
        run: T("Run · submit once", { status: "pending", role: "adapter", provider: "adapter", lastChange: 11 * 60 + 10, activity: "Not started", next: "Right after deploy, under the same lock" }),
        observe: T("Observe · job status", { status: "pending", role: "adapter", provider: "adapter", lastChange: 11 * 60 + 10, activity: "Not started", next: "—" }),
        validate: T("Validate · data checks", { status: "pending", role: "adapter", provider: "adapter", lastChange: 11 * 60 + 10, activity: "Not started", next: "—" }),
        report: T("Report to Ops chat", { status: "pending", role: "lead", provider: "origin", model: "Opus 5.5", lastChange: 11 * 60 + 10, activity: "Not started", next: "—" }),
      },
      edges: [["origin", "build"], ["origin", "watch"], ["build", "test"], ["build", "review"], ["test", "release"], ["review", "release"], ["watch", "release"], ["release", "deploy"], ["deploy", "run"], ["run", "observe"], ["observe", "validate"], ["validate", "report"]],
      groups: { "g-checks": { label: "Checks before release", members: ["test", "review", "watch"] } },
      findings: {}, merges: [],
    },
    "fl-eu-pilot": {
      workspace: "ws-research-eu", title: "Research · EU buyers pilot", started: 12 * 60 + 15, phase: "running", planRev: 1, ctxRev: 1, max: 2,
      origin: { agentId: "ag_eu_3b90", name: "EU pilot chat", provider: "codex", model: "gpt-5.3", state: "busy" },
      nodes: {
        origin: { kind: "origin", title: "EU pilot chat · plan approved", status: "done", lastChange: 12 * 60 + 15, provider: "codex", agentId: "ag_eu_3b90" },
        fork: { kind: "fork", title: "Fork · 3 branches" },
        R1: T("R1 · EU buyers", { status: "done", role: "buyer", provider: "codex", model: "gpt-5.3", attempt: 1, agentId: "ag_r1_e001", lastChange: 13 * 60 + 2, activity: "Report delivered", next: "—", usage: U(120000, 8000, 260000, 22, 0.84) }),
        R2: T("R2 · EU resellers", { status: "done", role: "analyst", provider: "claude", model: "Sonnet 5.5", attempt: 1, agentId: "ag_r2_e002", lastChange: 13 * 60 + 20, activity: "Report delivered", next: "—", usage: U(98000, 6100, 190000, 18) }),
        R3: T("R3 · Requests and budgets (EU)", { status: "needs", role: "buyer", provider: "codex", model: "gpt-5.3", attempt: 2, agentId: "ag_r3_e7d3", lastChange: 13 * 60 + 41, activity: "Paused on a scope question", next: "Resumes after your answer", usage: U(77000, 5200, 150000, 15, 0.55) }),
        join: { kind: "join", title: "Join · all 3 required" },
        S: T("Synthesis · EU pilot", { status: "pending", role: "lead", provider: "origin", model: "gpt-5.3", lastChange: 12 * 60 + 15, activity: "Not started", next: "Starts when R3 reports" }),
      },
      edges: [["origin", "fork"], ["fork", "R1"], ["fork", "R2"], ["fork", "R3"], ["R1", "join"], ["R2", "join"], ["R3", "join"], ["join", "S"]],
      groups: {}, findings: {}, merges: [],
    },
  };
}
function fixtures() {
  return {
    clock: 14 * 60 + 20,
    flows: { "fl-research": researchFlow(), ...staticFlows() },
    inbox: [{ id: "in-eu", type: "Question", flow: "fl-eu-pilot", node: "R3", attempt: 2, version: 1, asked: 13 * 60 + 41, unblocks: "R3, then EU pilot synthesis",
      question: "Do academic requests count as purchases?", context: "EU pilot only. Two Dutch universities asked for bulk exports under a research licence.",
      multi: true, options: [{ label: "Paid research licences", detail: "The university paid a licence fee" }, { label: "Grant-funded bulk orders", detail: "Paid from a research grant" }, { label: "Free research exports", detail: "No money changed hands" }] }],
    transcripts: {
      "fl-research/origin": [
        { who: "you", t: 14 * 60 + 16, text: "Who actually buys French public data products? I want evidence, not founder claims." },
        { who: "agent", t: 14 * 60 + 19, text: "Proposal: three research branches. B1 international buyers, B2 solo data businesses, B3 actual requests and purchasing budgets. Each returns sourced findings with limitations.", proposal: true },
      ],
      "fl-eu-pilot/R3": [
        { who: "sys", t: 13 * 60 + 9, text: "Seat R3 · attempt 2 · Codex gpt-5.3" },
        { who: "q", t: 13 * 60 + 41, text: "Do academic requests count as purchases? Two Dutch universities asked for bulk exports under a research licence." },
      ],
      "fl-pipeline/origin": [
        { who: "you", t: 11 * 60 + 8, text: "Ship ingest v2.3 to eu-west after tests and review. Don't fight the backfill for the lock." },
        { who: "sys", t: 11 * 60 + 10, text: "Flow “Pipeline · ingest v2.3 release” started from this message." },
      ],
    },
    presets: [], lastReply: null, rejected: [],
  };
}

/* ============================== DOMAIN ============================== */
const STATUS = {
  done:    { label: "Done",      glyph: "✓", tone: "good" },
  running: { label: "Running",   glyph: "●", tone: "info" },
  needs:   { label: "Needs you", glyph: "?", tone: "warn" },
  waiting: { label: "Waiting",   glyph: "⏸", tone: "wait" },
  queued:  { label: "Queued",    glyph: "≡", tone: "muted" },
  pending: { label: "Pending",   glyph: "○", tone: "muted" },
  draft:   { label: "Draft",     glyph: "✎", tone: "muted" },
  removed: { label: "Removed",   glyph: "–", tone: "muted" },
};
let CLOCK = 14 * 60 + 20; // render-time copy of data.clock
const isStruct = n => n.kind === "fork" || n.kind === "join";
const isSeat = n => n.kind === "task" && n.sim;
const clone = o => JSON.parse(JSON.stringify(o));
const fmtT = m => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const ago = m => { const d = CLOCK - m; return d < 1 ? "just now" : d < 60 ? `${d} min ago` : `${Math.floor(d / 60)} h ${d % 60} min ago`; };
const nextCheck = w => Math.max(w.nextCheck, CLOCK + 2 - (CLOCK % 2));
const kfmt = n => n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1000 ? Math.round(n / 1000) + "k" : String(n);

// Execution edges only. Fork edges record history ("B2a came from B2"), not a prerequisite.
const live = flow => flow.edges.filter(e => !flow.nodes[e[0]]?.removed && !flow.nodes[e[1]]?.removed);
function preds(flow, id) { return live(flow).filter(e => e[1] === id && e[2] !== "fork").map(e => e[0]); }
function succs(flow, id) { return live(flow).filter(e => e[0] === id && e[2] !== "fork").map(e => e[1]); }
function topo(flow) {
  const E = live(flow), ids = Object.keys(flow.nodes).filter(i => !flow.nodes[i].removed), indeg = {}, out = [];
  ids.forEach(i => indeg[i] = E.filter(e => e[1] === i).length);
  const q = ids.filter(i => !indeg[i]);
  while (q.length) { const n = q.shift(); out.push(n); E.filter(e => e[0] === n).forEach(e => { if (--indeg[e[1]] === 0) q.push(e[1]); }); }
  return out;
}
function closure(flow, id, dir) {
  const E = live(flow), seen = new Set(), stack = [id];
  while (stack.length) { const c = stack.pop(); E.filter(e => dir === "up" ? e[1] === c : e[0] === c).map(e => dir === "up" ? e[0] : e[1]).forEach(n => { if (!seen.has(n)) { seen.add(n); stack.push(n); } }); }
  return seen;
}
function blockers(flow, id) {
  const out = [], seen = new Set();
  const walk = n => preds(flow, n).forEach(p => {
    if (seen.has(p)) return; seen.add(p);
    const pn = flow.nodes[p];
    if (isStruct(pn)) walk(p); else if (pn.status !== "done") out.push(p);
  });
  walk(id); return out;
}
function unblocks(flow, id) {
  const out = [], seen = new Set();
  const walk = n => succs(flow, n).forEach(s => { if (seen.has(s)) return; seen.add(s); isStruct(flow.nodes[s]) ? walk(s) : out.push(s); });
  walk(id); return out;
}
const activeIn = flow => Object.entries(flow.nodes).filter(([, n]) => n.status === "running" && n.holdsSlot).map(([id]) => id);
function allActive(data) { return Object.entries(data.flows).flatMap(([fid, f]) => activeIn(f).map(nid => ({ fid, nid }))); }
function allQueued(data) { return Object.entries(data.flows).flatMap(([fid, f]) => Object.entries(f.nodes).filter(([, n]) => n.status === "queued").map(([nid]) => ({ fid, nid }))); }
function flowSummary(flow) {
  const c = {}; Object.values(flow.nodes).forEach(n => { if (n.kind === "task" && !n.removed) c[n.status] = (c[n.status] || 0) + 1; });
  return ["needs", "running", "waiting", "queued", "done", "draft"].filter(k => c[k]).map(k => `${c[k]} ${STATUS[k].label.toLowerCase()}`).join(" · ");
}
function flowCost(flow) {
  let usd = 0, sub = 0, min = 0;
  Object.values(flow.nodes).forEach(n => { if (!n.usage) return; min += n.usage.min; if (BILLING[n.provider] === "api") usd += n.usage.usd; else sub += n.usage.tin + n.usage.tout; });
  return { usd, sub, min };
}

/* ---- findings and merge ---- */
const curFindings = flow => Object.values(flow.findings);
function publish(flow, id, stage, t) {
  const defs = FINDINGS[id]?.[stage] || [], n = flow.nodes[id];
  n.rev += 1;
  defs.forEach(d => {
    const f = flow.findings[d.id];
    if (f) Object.assign(f, d, { rev: f.rev + 1, seatRev: n.rev, changed: t });
    else flow.findings[d.id] = { ...d, seat: id, rev: 1, seatRev: n.rev, delivered: 0, decision: null, changed: t };
  });
  return defs.length;
}
// Findings eligible for a merge: new or revised since delivery, not rejected or challenged at this revision.
function candidates(flow) {
  return curFindings(flow).filter(f => f.rev > f.delivered && !(f.decision && f.decision.rev === f.rev && (f.decision.d === "reject" || f.decision.d === "challenge")));
}
function readySeats(flow) { return [...new Set(candidates(flow).map(f => f.seat))]; }
function mergeBasis(flow) { const b = {}; readySeats(flow).forEach(s => b[s] = flow.nodes[s].rev); return b; }
function isStale(flow, draft) { return Object.entries(draft.basis).some(([s, r]) => flow.nodes[s].rev !== r); }
function dupSources(list) {
  const by = {}; list.forEach(f => f.sources.forEach(s => (by[s] ||= new Set()).add(f.seat)));
  return Object.entries(by).filter(([, seats]) => seats.size > 1).map(([s, seats]) => ({ s, seats: [...seats] }));
}
function composeMerge(flow, draft) {
  const list = candidates(flow).filter(f => draft.basis[f.seat] !== undefined);
  const d = f => draft.disp[f.id] || "accept";
  const acc = list.filter(f => d(f) === "accept"), deferred = list.filter(f => d(f) === "defer"), rej = list.filter(f => d(f) === "reject"), ch = list.filter(f => d(f) === "challenge");
  const open = Object.entries(flow.nodes).filter(([id, n]) => isSeat(n) && !n.removed && n.status !== "done" && draft.basis[id] === undefined && !["R1", "R2"].includes(id)).map(([id, n]) => `${id} (${STATUS[n.status].label.toLowerCase()})`);
  const included = Object.entries(draft.basis).map(([s, r]) => `${s} r${r}${flow.nodes[s].status !== "done" ? " (checkpoint, still running)" : ""}`);
  const conflicts = acc.filter(f => f.conflict && (acc.some(g => g.id === f.conflict) || flow.findings[f.conflict]?.delivered)).filter(f => f.id < f.conflict || !acc.some(g => g.id === f.conflict));
  const lines = [
    `Flow update · merge ${flow.merges.length + 1} · plan r${flow.planRev} · context r${flow.ctxRev}`,
    `Included: ${included.join(", ") || "none"}.${open.length ? ` Not included yet: ${open.join(", ")}.` : ""}`,
    "", "Accepted findings:",
    ...acc.map(f => `• [${f.id}] ${f.claim}${f.reassess ? " (reassess under " + f.reassess + ")" : ""}`),
  ];
  if (conflicts.length) lines.push("", "Disagreement kept open:", ...conflicts.map(f => `• [${f.id}] and [${f.conflict}] disagree. Neither is settled.`));
  const dups = dupSources(acc);
  if (dups.length) lines.push("", `Shared sources counted once: ${dups.map(x => x.s).join(", ")}.`);
  lines.push("", `Deferred: ${deferred.length}. Rejected: ${rej.length}. Challenged: ${ch.length}${ch.length ? " (sent back to " + [...new Set(ch.map(f => f.seat))].join(", ") + ")" : ""}.`);
  return { text: lines.join("\n"), acc, deferred, rej, ch, list };
}

/* ---- scheduler ---- */
const SEAT_AGENT = { B1: "ag_b1_c41a", B2: "ag_b2_9e07", B3: "ag_b3_51d2", B2a: "ag_b2a_6d31", B2b: "ag_b2b_0f88", R1: "ag_r1_77aa" };
function schedule(flow, data) {
  if (flow.phase !== "running") return;
  const order = topo(flow);
  for (const id of order) {
    const n = flow.nodes[id];
    if (n.status !== "queued") continue;
    if (activeIn(flow).length >= flow.max) { n.activity = `Queued · ${flow.max} of ${flow.max} slots in use`; n.next = `Starts when a slot frees (position ${order.filter(i => flow.nodes[i].status === "queued").indexOf(id) + 1})`; continue; }
    if (blockers(flow, id).length) { n.status = "pending"; continue; }
    n.status = "running"; n.holdsSlot = true; n.lastChange = data.clock;
    if (!n.attempt) n.attempt = 1;
    n.agentId ||= SEAT_AGENT[id] || "ag_" + id.toLowerCase() + "_0000";
    n.activity = n.sim.progress ? "Resumed" : "Started · reading the brief and context package";
    n.next = "Work, then report";
    (data.transcripts[`fl-research/${id}`] ||= []).push({ who: "sys", t: data.clock, text: `${n.sim.progress ? "Resumed" : "Started"} · ${PROVIDERS[n.provider]} ${n.model} · ${n.profile} profile · plan r${flow.planRev} · context r${flow.ctxRev}` });
  }
}
const PROGRESS = { B1: ["Searching EU and Swiss procurement portals", "Reading 6 reseller client pages"], B2: ["Listing reuse pages on data.gouv", "Checking filings on infogreffe", "Reading founder interviews", "Cross-checking revenue claims", "Writing the report"],
  B3: ["Scanning forums and tenders", "Totalling budgets"], B2a: ["Interviewing founder posts"], B2b: ["Reading DVF licence terms"] };
function tick(data) {
  data.clock += 10;
  const flow = data.flows["fl-research"], t = data.clock;
  if (flow.phase === "running") {
    for (const [id, n] of Object.entries(flow.nodes)) {
      if (!isSeat(n) || n.status !== "running") continue;
      const s = n.sim; s.progress = (s.progress || 0) + 10;
      n.usage.tin += 38000; n.usage.tout += 2400; n.usage.cache += 96000; n.usage.min += 10;
      if (BILLING[n.provider] === "api") n.usage.usd = +(n.usage.usd + 0.42).toFixed(2);
      n.lastChange = t; n.activity = (PROGRESS[id] || ["Working"])[Math.min(Math.floor(s.progress / 10) - 1, (PROGRESS[id] || [1]).length - 1)];
      const tr = (data.transcripts[`fl-research/${id}`] ||= []);
      if (s.askAt && !s.asked && s.progress >= s.askAt) {
        s.asked = true; n.status = "needs"; n.holdsSlot = false; n.activity = "Paused on a scope question"; n.next = "Resumes after your answer";
        const q = { id: "in-" + id + "-1", type: "Question", flow: "fl-research", node: id, attempt: n.attempt, version: 1, asked: t, unblocks: `${id}, then the join and the merge`,
          question: "Do academic requests count as purchasing demand?", context: "3 of 11 requests come from universities. They rarely pay list price. Counting them changes the demand estimate by about 25%.",
          multi: false, options: [{ label: "Count them separately as low-price demand", detail: "Recommended by B3. Keeps both numbers visible." }, { label: "Count them as purchasing demand", detail: "The estimate rises by about 25%" }, { label: "Exclude them", detail: "Only commercial buyers count" }] };
        data.inbox.push(q); n.inbox = q.id;
        tr.push({ who: "q", t, text: q.question + " " + q.context });
        continue;
      }
      if (s.checkpointAt && !s.checkpointed && s.progress >= s.checkpointAt) {
        s.checkpointed = true; const k = publish(flow, id, "checkpoint", t);
        tr.push({ who: "agent", t, text: `Checkpoint r${n.rev}: ${k} findings so far. Still working.` });
      }
      if (s.progress >= s.work) {
        n.status = "done"; n.holdsSlot = false; const k = publish(flow, id, "final", t);
        n.activity = `Report r${n.rev} delivered · ${k} finding${k === 1 ? "" : "s"}`; n.next = "Waiting for the join";
        tr.push({ who: "agent", t, text: `Report r${n.rev} ready with ${k} finding${k === 1 ? "" : "s"}.` });
      }
    }
    schedule(flow, data);
  }
}

/* ---- layout (unchanged from A, plus fork edges) ---- */
function groupsOf(flow, id) { return Object.entries(flow.groups).filter(([, g]) => g.members.includes(id)).map(([gid]) => gid); }
function visibleGraph(flow, collapsed) {
  const rep = id => {
    const cg = groupsOf(flow, id).filter(g => collapsed.includes(g));
    if (!cg.length) return id;
    cg.sort((a, b) => flow.groups[b].members.length - flow.groups[a].members.length);
    return "grp:" + cg[0];
  };
  const nodes = {};
  topo(flow).forEach(id => {
    const r = rep(id);
    if (r === id) nodes[id] = flow.nodes[id];
    else if (!nodes[r]) { const gid = r.slice(4), g = flow.groups[gid]; nodes[r] = { kind: "group", gid, title: g.label, members: g.members }; }
  });
  const seen = new Set(), edges = [];
  live(flow).forEach(([a, b, k]) => { const ra = rep(a), rb = rep(b), key = ra + ">" + rb; if (ra !== rb && !seen.has(key) && nodes[ra] && nodes[rb]) { seen.add(key); edges.push([ra, rb, k]); } });
  return { nodes, edges, rep };
}
const SIZE = k => (k === "fork" || k === "join") ? { w: 36, h: 36 } : (k === "origin" || k === "delivery" || k === "gate") ? { w: 176, h: 96 } : { w: 224, h: 96 };
function layout(vg, flow) {
  const ids = Object.keys(vg.nodes), P = id => vg.edges.filter(e => e[1] === id).map(e => e[0]);
  const depth = {};
  const d = id => depth[id] ?? (depth[id] = Math.max(0, ...P(id).map(p => d(p) + 1)));
  ids.forEach(d);
  const layers = [];
  ids.forEach((id, i) => (layers[depth[id]] ||= []).push({ id, i }));
  const pos = {}; let x = 0;
  const groupKey = id => { const n = vg.nodes[id]; if (n.kind === "group") return n.gid; const gs = groupsOf(flow, id).filter(g => vg.nodes["grp:" + g] === undefined); return gs.sort((a, b) => flow.groups[a].members.length - flow.groups[b].members.length)[0] || ""; };
  layers.forEach(layer => {
    if (!layer) return;
    layer.forEach(o => { const ps = P(o.id).filter(p => pos[p]); o.bc = ps.length ? ps.reduce((s, p) => s + pos[p].cy, 0) / ps.length : 0; });
    layer.sort((a, b) => a.bc - b.bc || a.i - b.i);
    const w = Math.max(...layer.map(o => SIZE(vg.nodes[o.id].kind).w));
    let y = 0; const placed = [];
    layer.forEach((o, k) => {
      const s = SIZE(vg.nodes[o.id].kind);
      if (k) y += (groupKey(o.id) !== groupKey(layer[k - 1].id) ? 74 : 26);
      placed.push({ id: o.id, y, s }); y += s.h;
    });
    const off = -y / 2;
    placed.forEach(p => { pos[p.id] = { x: x + (w - p.s.w) / 2, y: p.y + off, w: p.s.w, h: p.s.h, cy: p.y + off + p.s.h / 2 }; });
    x += w + 52;
  });
  return pos;
}
function bounds(rects) {
  const xs = rects.flatMap(r => [r.x, r.x + r.w]), ys = rects.flatMap(r => [r.y, r.y + r.h]);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}
function fitViewport(rects, W, H) {
  const b = bounds(rects), pad = 40;
  const scale = Math.max(0.3, Math.min(1.25, (W - pad * 2) / b.w, (H - pad * 2) / b.h));
  return { scale, tx: W / 2 - (b.x + b.w / 2) * scale, ty: H / 2 - (b.y + b.h / 2) * scale };
}

/* ============================== STATE ============================== */
function initialStateB(scenario = "fresh") {
  let s = {
    scenario, data: fixtures(),
    flowId: "fl-research", view: "graph", tab: "overview",
    selected: {}, viewports: {}, collapsed: {}, focus: {},
    popover: null, conv: null, dialog: null, toast: null, drafts: {}, picks: {}, cite: null,
    narrow: { filter: "all", detail: null, scroll: 0 },
  };
  if (scenario === "midrun" || scenario === "empty") {
    s = reduce(s, { type: "CREATE_FLOW" });
    s = reduce(s, { type: "RUN" });
    for (let i = 0; i < 3; i++) s = reduce(s, { type: "TICK" });
    s = { ...s, selected: { "fl-research": "B2" }, toast: null };
  }
  if (scenario === "empty") {
    s.data.inbox.forEach(i => { i.resolved = true; });
    const n = s.data.flows["fl-research"].nodes.B3; n.status = "queued"; schedule(s.data.flows["fl-research"], s.data);
    s.data.flows["fl-eu-pilot"].nodes.R3.status = "done";
  }
  return s;
}
function withData(s, fn) { const data = clone(s.data); const extra = fn(data) || {}; return { ...s, data, ...extra }; }
function reduceB(s, ev) {
  const flow = s.data.flows[s.flowId];
  switch (ev.type) {
    case "SET_FLOW": return { ...s, flowId: ev.id, popover: null, tab: "overview", narrow: { ...s.narrow, detail: null } };
    case "SELECT": return { ...s, selected: { ...s.selected, [ev.flowId || s.flowId]: ev.id }, flowId: ev.flowId || s.flowId };
    case "SET_VIEW": return { ...s, view: ev.view };
    case "SET_TAB": return { ...s, tab: ev.tab };
    case "VIEWPORT": return { ...s, viewports: { ...s.viewports, [ev.key || ev.flowId]: ev.vp } };
    case "TOGGLE_GROUP": {
      const cur = s.collapsed[s.flowId] || [], on = cur.includes(ev.gid), sel = s.selected[s.flowId];
      const selected = on && sel === "grp:" + ev.gid ? { ...s.selected, [s.flowId]: flow.groups[ev.gid].members.find(m => !isStruct(flow.nodes[m])) } : (!on && flow.groups[ev.gid].members.includes(sel) ? { ...s.selected, [s.flowId]: "grp:" + ev.gid } : s.selected);
      return { ...s, collapsed: { ...s.collapsed, [s.flowId]: on ? cur.filter(g => g !== ev.gid) : [...cur, ev.gid] }, selected };
    }
    case "FOCUS": return { ...s, focus: { ...s.focus, [s.flowId]: ev.id } };
    case "POPOVER": return { ...s, popover: s.popover === ev.name ? null : ev.name };
    case "CLOSE_POPOVER": return { ...s, popover: null };
    case "OPEN_CONV": return { ...s, popover: null, cite: null, conv: { flowId: ev.flowId, nodeId: ev.nodeId, returnTo: { flowId: s.flowId, selected: s.selected[s.flowId], vp: s.viewports[s.flowId], focusKey: ev.focusKey } } };
    case "CLOSE_CONV": return { ...s, conv: null, cite: null, flowId: s.conv.returnTo.flowId, selected: { ...s.selected, [s.conv.returnTo.flowId]: s.conv.returnTo.selected }, viewports: s.conv.returnTo.vp ? { ...s.viewports, [s.conv.returnTo.flowId]: s.conv.returnTo.vp } : s.viewports };
    case "DRAFT": return { ...s, drafts: { ...s.drafts, [ev.key]: ev.text } };
    case "PICK": { const cur = s.picks[ev.inboxId] || [], on = cur.includes(ev.v);
      return { ...s, picks: { ...s.picks, [ev.inboxId]: ev.multi ? (on ? cur.filter(x => x !== ev.v) : [...cur, ev.v]) : (on ? [] : [ev.v]) } }; }
    case "CITE": return { ...s, cite: s.cite === ev.id ? null : ev.id };
    case "TOAST_DONE": return { ...s, toast: null };
    case "NARROW_FILTER": return { ...s, narrow: { ...s.narrow, filter: ev.filter } };
    case "NARROW_OPEN": return { ...s, selected: { ...s.selected, [s.flowId]: ev.id }, narrow: { ...s.narrow, detail: ev.id, scroll: ev.scroll } };
    case "NARROW_BACK": return { ...s, narrow: { ...s.narrow, detail: null } };
    case "RESET": return initialState(ev.scenario ?? s.scenario);

    /* ---- plan ---- */
    case "CREATE_FLOW": return withData(s, d => { const f = d.flows["fl-research"]; f.phase = "plan"; return { flowId: "fl-research", conv: null, toast: "Flow created from Main chat's proposal (message at 14:19). Nothing was copied by hand." }; });
    case "PLAN_EDIT": return withData(s, d => { const f = d.flows["fl-research"], n = f.nodes[ev.id]; if (ev.field === "objective") n.brief.objective = ev.value; else { n[ev.field] = ev.value; if (ev.field === "provider") n.model = MODELS[ev.value][0]; if (ev.field === "profile") n.role = ev.value; } f.edited = true; });
    case "PLAN_REMOVE": return withData(s, d => { const f = d.flows["fl-research"]; f.nodes[ev.id].removed = !f.nodes[ev.id].removed; f.edited = true; });
    case "ADD_REVIEWER": return withData(s, d => {
      const f = d.flows["fl-research"];
      if (f.nodes.R2) { f.nodes.R2.removed = false; } else {
        f.nodes.R2 = seat("R2", "Review 2 · verify the sources", "claude", "Sonnet 5.5", "verifier", "Open every cited source. Mark findings whose source does not say what the claim says.", { work: 20 });
        f.edges.push(["join", "R2"], ["R2", "M"]);
      }
      f.edited = true; return { toast: "Second reviewer added: Review 2 · verifier on Claude Code" };
    });
    case "SET_MAX": return withData(s, d => { const f = d.flows[ev.flowId || "fl-research"]; f.max = Math.max(1, Math.min(4, f.max + ev.delta)); f.edited = f.phase === "plan" || f.edited; if (f.phase === "running") schedule(f, d); });
    case "SAVE_PRESET": return withData(s, d => {
      const f = d.flows["fl-research"], name = (ev.name || "").trim() || `Research preset ${d.presets.length + 1}`;
      const seats = Object.entries(f.nodes).filter(([, n]) => isSeat(n)).map(([id, n]) => ({ id, provider: n.provider, model: n.model, profile: n.profile, objective: n.brief.objective, removed: !!n.removed }));
      d.presets.push({ name, seats, max: f.max });
      return { toast: `Preset “${name}” saved: ${seats.filter(x => !x.removed).length} seats, max ${f.max} at once`, drafts: { ...s.drafts, preset: "" } };
    });
    case "APPLY_PRESET": return withData(s, d => {
      const f = d.flows["fl-research"], p = d.presets[ev.index]; if (!p) return;
      p.seats.forEach(x => { if (!f.nodes[x.id]) { f.nodes[x.id] = seat(x.id, "Review 2 · verify the sources", x.provider, x.model, x.profile, x.objective, { work: 20 }); f.edges.push(["join", x.id], [x.id, "M"]); } Object.assign(f.nodes[x.id], { provider: x.provider, model: x.model, profile: x.profile, role: x.profile, removed: x.removed }); f.nodes[x.id].brief.objective = x.objective; });
      f.max = p.max; return { toast: `Preset “${p.name}” applied` };
    });
    case "RUN": return withData(s, d => {
      const f = d.flows["fl-research"]; f.phase = "running"; f.planRev = 1; f.started = d.clock;
      f.nodes.plan.status = "done"; f.nodes.plan.activity = "Plan r1 frozen at launch"; f.nodes.plan.next = "—"; f.nodes.plan.lastChange = d.clock;
      Object.entries(f.nodes).forEach(([id, n]) => { if (isSeat(n) && !n.removed) { n.status = ["R1", "R2"].includes(id) ? "pending" : "queued"; n.lastChange = d.clock; n.next = "Waits for the join"; } });
      d.transcripts["fl-research/origin"].push({ who: "sys", t: d.clock, text: "Flow “Research · buyers of French data” started from the proposal above, plan r1. This chat stays free. The flow sends one reconciled reply here after your merge review." });
      schedule(f, d);
      return { toast: `Plan r1 frozen. ${activeIn(f).length} seats running, ${Object.values(f.nodes).filter(n => n.status === "queued").length} queued (max ${f.max} at once).`, selected: { ...s.selected, "fl-research": s.selected["fl-research"] || "B2" } };
    });
    case "TICK": return withData(s, d => { tick(d); return { toast: `Simulated clock +10 min → ${fmtT(d.clock)}` }; });

    /* ---- replies ---- */
    case "REPLY": return withData(s, d => {
      const item = d.inbox.find(i => i.id === ev.inboxId);
      const f = d.flows[item.flow], n = f.nodes[item.node], key = `${item.flow}/${item.node}`, tr = (d.transcripts[key] ||= []);
      if (item.resolved || item.version !== ev.version) {
        const msg = `Rejected an outdated reply to ${item.node} (question v${ev.version}). ${item.node} already got your answer at ${fmtT(item.answeredAt)}.`;
        tr.push({ who: "sys", t: d.clock, text: msg }); d.rejected.push({ t: d.clock, inbox: item.id, text: ev.text });
        return { toast: msg };
      }
      item.resolved = true; item.answeredAt = d.clock; item.answer = ev.text;
      tr.push({ who: "you", t: d.clock, text: ev.text });
      n.status = "queued"; n.holdsSlot = false; n.lastChange = d.clock; n.inbox = null;
      if (item.flow === "fl-research") schedule(f, d); else { n.status = "running"; }
      tr.push({ who: "sys", t: d.clock, text: `Delivered to ${item.node} · attempt ${n.attempt} only (question v${item.version}). ${n.status === "running" ? "It resumes now." : "It is queued: the flow's slots are busy."}` });
      return { toast: `Answer delivered to ${item.node} in ${WORKSPACES[f.workspace].name} only`, drafts: { ...s.drafts, ["inbox/" + item.id]: "", [key]: "" } };
    }, d => d);
    case "SEND": return withData(s, d => {
      const key = `${ev.flowId}/${ev.nodeId}`, f = d.flows[ev.flowId], n = f.nodes[ev.nodeId], tr = (d.transcripts[key] ||= []);
      tr.push({ who: "you", t: d.clock, text: ev.text });
      if (ev.nodeId === "origin") {
        tr.push({ who: "agent", t: d.clock, text: "(simulated) Noted. I'll keep this separate from the running flow." });
        return { toast: `Sent to ${f.origin.name} only. Running seats are unaffected.`, drafts: { ...s.drafts, [key]: "" } };
      }
      n.attempt = (n.attempt || 0) + (n.status === "running" ? 0 : 1);
      tr.push({ who: "sys", t: d.clock, text: n.status === "running" ? `Follow-up queued. ${ev.nodeId} reads it after its current turn ends.` : `Follow-up sent to ${ev.nodeId}. Same session ${n.agentId}, attempt ${n.attempt}.` });
      return { toast: `Follow-up for ${ev.nodeId} only`, drafts: { ...s.drafts, [key]: "" } };
    });

    /* ---- dialogs ---- */
    case "OPEN_DIALOG": return { ...s, popover: null, dialog: { ...ev.dialog, returnFocus: ev.focusKey } };
    case "CLOSE_DIALOG": return { ...s, dialog: null };
    case "DIALOG_SET": return { ...s, dialog: { ...s.dialog, ...ev.patch } };
    case "FORK": return withData(s, d => {
      const f = d.flows["fl-research"], dl = s.dialog, src = f.nodes[dl.seat];
      const fid = "f" + dl.seat; f.nodes[fid] = { kind: "fork", title: `Fork · from ${dl.seat}` };
      f.edges.push([dl.seat, fid, "fork"]);
      const inherited = Object.keys(dl.evidence).filter(k => dl.evidence[k]);
      dl.children.forEach(c => {
        f.nodes[c.id] = seat(c.id, c.title, c.provider, c.model, c.profile, `${c.title.split(" · ")[1]}. Build on the inherited evidence. Do not redo it.`, { work: 20 });
        Object.assign(f.nodes[c.id], { status: "queued", lastChange: d.clock, inherited, forkedFrom: `${dl.seat} r${src.rev}`, activity: "Queued", next: "Starts when a slot frees" });
        f.edges.push([fid, c.id], [c.id, "join"]);
      });
      const g = f.groups["g-branches"]; g.members.push(fid, ...dl.children.map(c => c.id));
      f.groups["g-" + dl.seat + "-fork"] = { label: `${dl.seat} forks`, members: [fid, ...dl.children.map(c => c.id)] };
      (d.transcripts[`fl-research/${dl.seat}`] ||= []).push({ who: "sys", t: d.clock, text: `Forked into ${dl.children.map(c => c.id).join(" and ")} with ${inherited.length} inherited finding(s). ${dl.seat} keeps running in its own session.` });
      schedule(f, d);
      return { dialog: null, toast: `Forked ${dl.seat} into ${dl.children.map(c => c.id).join(" and ")}. New sessions, ${inherited.length} findings inherited.`, selected: { ...s.selected, "fl-research": dl.children[0].id } };
    });
    case "FOLLOW_UP": return withData(s, d => {
      const f = d.flows["fl-research"], dl = s.dialog, n = f.nodes[dl.seat];
      const tr = (d.transcripts[`fl-research/${dl.seat}`] ||= []);
      tr.push({ who: "you", t: d.clock, text: followTextOf(dl) });
      if (n.status !== "running") n.attempt += 1;
      tr.push({ who: "sys", t: d.clock, text: `Follow-up in the same session ${n.agentId}${n.status === "running" ? " · read after the current turn" : ` · attempt ${n.attempt}`}. Full context kept.` });
      return { dialog: null, toast: `Follow-up sent to ${dl.seat}, same session` };
    });
    case "ADD_CONSTRAINT": return withData(s, d => {
      const f = d.flows["fl-research"], dl = s.dialog, text = dl.text.trim(), tag = (CONSTRAINT_SUGGESTIONS.find(c => c.text === text) || {}).tag;
      const id = "C" + (f.constraints.length + 1); f.ctxRev += 1;
      f.constraints.push({ id, text, rev: f.ctxRev, at: d.clock });
      const hit = curFindings(f).filter(x => tag && x.tags.includes(tag));
      hit.forEach(x => { x.reassess = id; });
      Object.entries(f.nodes).filter(([, n]) => isSeat(n) && n.status === "running").forEach(([sid]) => (d.transcripts[`fl-research/${sid}`] ||= []).push({ who: "sys", t: d.clock, text: `New constraint ${id}: “${text}”. Context r${f.ctxRev}. Read after the current turn.` }));
      return { dialog: null, toast: `${id} added (context r${f.ctxRev}). ${hit.length} conclusion(s) marked Reassess. Evidence kept.` };
    });
    case "OPEN_MERGE": { const f = s.data.flows["fl-research"]; return { ...s, popover: null, dialog: { kind: "merge", basis: mergeBasis(f), disp: {}, returnFocus: ev.focusKey } }; }
    case "MERGE_DISP": return { ...s, dialog: { ...s.dialog, disp: { ...s.dialog.disp, [ev.id]: ev.d } } };
    case "MERGE_REFRESH": { const f = s.data.flows["fl-research"]; return { ...s, dialog: { ...s.dialog, basis: mergeBasis(f), refreshed: true } }; }
    case "MERGE_SEND": return withData(s, d => {
      const f = d.flows["fl-research"], dl = s.dialog;
      if (isStale(f, dl)) return { toast: "Not sent: the preview is stale. Refresh it first." };
      const m = composeMerge(f, dl);
      m.list.forEach(x => {
        const fx = f.findings[x.id], dd = dl.disp[x.id] || "accept";
        if (dd === "accept") fx.delivered = fx.rev;
        fx.decision = { d: dd, rev: fx.rev, merge: f.merges.length + 1 };
        if (dd === "challenge") (d.transcripts[`fl-research/${fx.seat}`] ||= []).push({ who: "you", t: d.clock, text: `Challenge on [${fx.id}] “${fx.claim}”: ${challengeText(dl, fx.id)}` });
      });
      f.merges.push({ n: f.merges.length + 1, at: d.clock, basis: dl.basis, accepted: m.acc.map(x => x.id + "@" + x.rev) });
      d.transcripts["fl-research/origin"].push({ who: "flow", t: d.clock, text: m.text, merge: f.merges.length });
      f.nodes.D.status = "done"; f.nodes.D.activity = `Merge ${f.merges.length} delivered at ${fmtT(d.clock)}`; f.nodes.D.lastChange = d.clock;
      return { dialog: null, toast: `Merge ${f.merges.length} sent to Main chat as one message. Receipt kept.` };
    });
    case "REVISE_SOURCE": return withData(s, d => {
      const f = d.flows["fl-research"]; publish(f, "B1", "revise", d.clock);
      (d.transcripts["fl-research/B1"] ||= []).push({ who: "agent", t: d.clock, text: `Source S-cad changed. Published r${f.nodes.B1.rev}: [F-B1-1] revised.` });
      return { toast: `B1 published r${f.nodes.B1.rev}: a source changed` };
    });
    default: return s;
  }
}

/* ============================== VIEW ============================== */
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pill = st => { const S = STATUS[st] || STATUS.pending; return `<span class="pill tone-${S.tone} ${st}"><span class="g" aria-hidden="true">${S.glyph}</span>${S.label}</span>`; };
const badge = (t, tone = "muted") => `<span class="badge tone-${tone}">${esc(t)}</span>`;
const wsTag = wid => { const w = WORKSPACES[wid]; return `<span class="ws" style="background:${w.color}">${esc(w.name)}</span>`; };
const prov = n => n.provider ? `${PROVIDERS[n.provider]}${n.model ? " · " + n.model : ""}` : "";
const isNarrow = () => window.innerWidth < 760;
const openInbox = d => d.inbox.filter(i => !i.resolved);
// One reply text from the picked options plus the optional free text.
function composeAnswer(item) {
  const picks = S.picks[item.id] || [], text = (S.drafts["inbox/" + item.id] || "").trim();
  const chosen = picks.length ? (item.multi ? "Selected: " + picks.join("; ") + "." : picks[0] + ".") : "";
  return [chosen, text && (chosen ? "Note: " + text : text)].filter(Boolean).join(" ");
}
function answerBox(item, kp, sendKey) {
  const picks = S.picks[item.id] || [], ans = composeAnswer(item), f = S.data.flows[item.flow];
  const opts = item.options || [];
  return `${opts.length ? `<div class="opts" role="group" aria-label="${item.multi ? "Pick any that apply" : "Pick one"}"><span class="note">${item.multi ? "Pick any that apply" : "Pick one"}</span>
    ${opts.map((o, i) => { const on = picks.includes(o.label); return `<button class="optbtn" role="${item.multi ? "checkbox" : "radio"}" aria-checked="${on}" data-act="pick" data-inbox="${item.id}" data-multi="${item.multi ? 1 : ""}" data-v="${esc(o.label)}" data-key="${kp}-o${i}">
      <span class="box" aria-hidden="true">${item.multi ? (on ? "☑" : "☐") : (on ? "◉" : "○")}</span><span><b>${esc(o.label)}</b>${o.detail ? `<br><span class="note">${esc(o.detail)}</span>` : ""}</span></button>`; }).join("")}</div>` : ""}
    <label class="note" for="${kp}-text">${opts.length ? (picks.length ? "Add a note (optional)" : "Or write your own answer") : "Your answer"}</label>
    <textarea id="${kp}-text" data-key="${kp}-text" data-draft="inbox/${item.id}" placeholder="${opts.length ? "Only if no option fits, or to add detail" : "Write your answer"}">${esc(S.drafts["inbox/" + item.id] || "")}</textarea>
    <div class="actions"><button class="btn primary" data-act="reply" data-inbox="${item.id}" data-version="${item.version}" data-key="${sendKey}" ${ans ? "" : "disabled"}>Send to ${esc(item.node)}</button>
    <span class="note">${ans ? `Sends “${esc(ans)}” to ${esc(item.node)} · attempt ${item.attempt} in ${esc(WORKSPACES[f.workspace].name)} only.` : "Pick an option or write an answer to enable Send."}</span></div>`;
}
function inboxCount(d) { return openInbox(d).length + (candidates(d.flows["fl-research"]).length ? 1 : 0); }

let S;
function dispatch(ev) {
  S = reduce(S, ev);
  render(); persist();
  if (S.toast) { clearTimeout(dispatch.t); dispatch.t = setTimeout(() => { S = reduce(S, { type: "TOAST_DONE" }); render(); }, 3200); }
}
window.__flows = { get state() { return S; }, dispatch, composeMerge, candidates };

function nodeLabel(flow, id) {
  if (id.startsWith("grp:")) return flow.groups[id.slice(4)].label;
  return flow.nodes[id].title.split(" · ")[0];
}
function chipFor(flow, id) { const n = flow.nodes[id]; return `<button class="chip" data-act="select" data-id="${id}" data-key="chip-${id}">${pill(n.status)} ${esc(nodeLabel(flow, id))}</button>`; }
function whyBanner(flow) {
  if (flow.phase === "ready") return `<div class="why wait" role="status"><b>Ready</b> · nothing runs until you press Start pipeline.</div>`;
  if (flow.phase === "finished") return `<div class="why ok" role="status"><b>Finished</b> · the report reached ${esc(flow.origin.name)}.</div>`;
  if (flow.phase === "plan") return `<div class="why wait" role="status"><b>Draft plan</b> · nothing runs until you press Run. Edits change the draft only.</div>`;
  const waits = Object.entries(flow.nodes).filter(([, n]) => n.status === "waiting" && n.wait);
  if (waits.length) {
    const [id, n] = waits[0], w = n.wait;
    return `<div class="why wait" role="status"><b>${esc(nodeLabel(flow, id))}</b> is waiting: ${esc(w.condition)} · held by ${esc(w.holder)}. <span>No model is active in this flow.</span> <span class="note">Next check ${fmtT(nextCheck(w))} (every ${w.every}).</span> <button class="link" data-act="select" data-id="${id}" data-key="why-${id}">Show</button></div>`;
  }
  const target = topo(flow).find(id => { const n = flow.nodes[id]; return n.kind === "task" && (n.status === "pending") && blockers(flow, id).length; });
  if (!target) return `<div class="why ok" role="status">Nothing is blocked.</div>`;
  const bl = blockers(flow, target), needs = bl.filter(b => flow.nodes[b].status === "needs").length;
  return `<div class="why${needs ? "" : " wait"}" role="status"><b>${esc(nodeLabel(flow, target))}</b> is waiting on ${bl.length} step${bl.length > 1 ? "s" : ""}: ${bl.map(b => chipFor(flow, b)).join(" ")}${needs ? ` <span class="note">${needs} need${needs > 1 ? "" : "s"} your answer.</span>` : ""}</div>`;
}

function renderTop() {
  const d = S.data, flow = d.flows[S.flowId], act = allActive(d), inb = inboxCount(d), here = activeIn(flow).length;
  const opts = Object.entries(WORKSPACES).map(([wid, w]) => {
    const fl = Object.entries(d.flows).filter(([, f]) => f.workspace === wid);
    return `<optgroup label="${esc(w.project)} › ${esc(w.name)}">${fl.map(([fid, f]) => `<option value="${fid}"${fid === S.flowId ? " selected" : ""}>${esc(f.title)}${openInbox(d).some(i => i.flow === fid) ? " · needs you" : ""}${f.phase === "proposal" ? " · proposal" : f.phase === "plan" ? " · draft" : ""}</option>`).join("")}</optgroup>`;
  }).join("") + `<option value="__new">＋ New flow from a template…</option>`;
  return `<header class="top">
    <span class="brand"><i aria-hidden="true"></i>Flows</span>
    <label class="sr" for="flowsel">Project and flow</label>
    <select id="flowsel" class="sel" data-key="flowsel">${opts}</select>
    <button class="chip origin" data-act="open-origin" data-key="origin" title="Open the conversation this flow reports to">
      <span aria-hidden="true">↩</span> Origin: <b>${esc(flow.origin.name)}</b> <small>${esc(PROVIDERS[flow.origin.provider])} · ${flow.origin.state === "busy" ? "busy" : "idle, free to chat"}</small></button>
    <button class="chip" data-act="templates" data-key="top-new">＋ New flow</button><button class="chip" data-act="profiles" data-key="top-profiles">Profiles</button>
    <span class="spacer"></span>
    <button class="chip" data-act="pop" data-name="capacity" data-key="cap" aria-expanded="${S.popover === "capacity"}" title="Model turns running now">
      Models <b>${here}/${flow.max}</b> <small>this flow · ${act.length} in all flows</small></button>
    <button class="chip" data-act="pop" data-name="inbox" data-key="inbox" aria-expanded="${S.popover === "inbox"}">
      Inbox <span class="count${inb ? "" : " zero"}">${inb}</span></button>
  </header>`;
}

function renderGraph(flow, opts = {}) {
  const collapsed = S.collapsed[S.flowId] || [], vg = visibleGraph(flow, collapsed), pos = layout(vg, flow);
  const sel = S.selected[S.flowId], focus = S.focus[S.flowId];
  let rel = null;
  if (focus && vg.nodes[focus] && !opts.preview) {
    const realId = focus.startsWith("grp:") ? flow.groups[focus.slice(4)].members[0] : focus;
    rel = new Set([focus, ...[...closure(flow, realId, "up"), ...closure(flow, realId, "down")].map(vg.rep)]);
  }
  const dim = id => rel && !rel.has(id) ? " dim" : "";
  let labels = "";
  const edges = vg.edges.map(([a, b, k]) => {
    const p = pos[a], q = pos[b], x1 = p.x + p.w, y1 = p.y + p.h / 2, x2 = q.x - 3, y2 = q.y + q.h / 2, c = Math.max(30, (x2 - x1) / 2);
    const done = vg.nodes[a].status === "done" || (isStruct(vg.nodes[a]) && blockers(flow, a).length === 0);
    const hot = sel && (a === sel || b === sel);
    return `<path class="edge${k === "fork" ? " fork" : done ? " done" : ""}${hot ? " hot" : ""}${rel && !(rel.has(a) && rel.has(b)) ? " dim" : ""}" d="M${x1},${y1} C${x1 + c},${y1} ${x2 - c},${y2} ${x2},${y2}" marker-end="url(#arr${hot ? "h" : ""})"/>`;
  }).join("");
  const gboxes = Object.entries(flow.groups).filter(([gid]) => !collapsed.includes(gid) && !vg.nodes["grp:" + gid]).map(([gid, g]) => {
    const reps = [...new Set(g.members.map(vg.rep))];
    if (reps.some(r => r.startsWith("grp:") && flow.groups[r.slice(4)].members.length > g.members.length)) return "";
    const vis = reps.filter(m => pos[m]); if (!vis.length) return "";
    const inner = Object.entries(flow.groups).filter(([og, o]) => og !== gid && !collapsed.includes(og) && o.members.every(m => g.members.includes(m))).length;
    const b = bounds(vis.map(m => pos[m])), pad = 14 + inner * 12;
    return `<div class="gbox${dim(g.members[0])}" style="left:${b.x - pad}px;top:${b.y - pad - 22}px;width:${b.w + pad * 2}px;height:${b.h + pad * 2 + 22}px">
      ${opts.preview ? "" : `<button data-act="group" data-gid="${gid}" data-key="g-${gid}" aria-label="Collapse group ${esc(g.label)}">▾ ${esc(g.label)} · ${g.members.filter(m => flow.nodes[m] && !isStruct(flow.nodes[m]) && !flow.nodes[m].removed).length}</button>`}</div>`;
  }).join("");
  const tag = opts.preview ? "div" : "button";
  const nodes = Object.entries(vg.nodes).map(([id, n]) => {
    const p = pos[id], st = `left:${p.x}px;top:${p.y}px`;
    if (isStruct(n)) {
      const ins = preds(flow, id), doneIn = ins.filter(i => blockers(flow, i).length === 0 && (isStruct(flow.nodes[i]) || flow.nodes[i].status === "done")).length;
      const from = live(flow).find(e => e[1] === id && e[2] === "fork");
      const label = n.kind === "fork" ? `${from ? "forked from " + from[0] + " · " : "fork · "}${succs(flow, id).length} branches` : `join · ${doneIn} of ${ins.length} in`;
      return `<${tag} class="struct ${n.kind}${sel === id ? " sel" : ""}${dim(id)}" style="${st}" data-act="select" data-id="${id}" data-key="n-${id}" aria-label="${esc(n.title)}, ${label}"><span aria-hidden="true">${n.kind === "fork" ? succs(flow, id).length : doneIn + "/" + ins.length}</span></${tag}>
        <div class="slabel${dim(id)}" style="left:${p.x + 18}px;top:${p.y + 40}px">${label}</div>`;
    }
    if (n.kind === "group") {
      const c = {}; n.members.forEach(m => { const mn = flow.nodes[m]; if (mn && !isStruct(mn)) c[mn.status] = (c[mn.status] || 0) + 1; });
      return `<button class="node k-group${sel === id ? " sel" : ""}${dim(id)}" style="${st};width:${p.w}px;height:${p.h}px" data-act="select" data-id="${id}" data-dbl="group" data-gid="${n.gid}" data-key="n-${id}">
        <div class="row"><span class="t">▸ ${esc(n.title)} (collapsed)</span></div>
        <div class="m">${Object.entries(c).map(([k, v]) => `${v} ${STATUS[k].label.toLowerCase()}`).join(" · ")}</div>
        <div class="m">Double-click, or Expand in the inspector</div></button>`;
    }
    const newF = n.kind === "gate" ? candidates(flow).length : 0;
    return `<${tag} class="node k-${n.kind} s-${n.status}${sel === id && !opts.preview ? " sel" : ""}${dim(id)}" style="${st};width:${p.w}px;height:${p.h}px" data-act="select" data-id="${id}" data-key="n-${id}" title="${esc(n.title)}">
      <div class="row">${n.kind === "gate" ? (newF ? pill("needs") : pill("pending")) : pill(n.status)}<span class="m">${esc(n.provider ? PROVIDERS[n.provider] : n.kind === "gate" ? "You" : "")}</span></div>
      <div class="t">${esc(n.title)}</div>
      <div class="m">${esc(n.kind === "gate" ? (newF ? `${newF} findings ready to merge` : n.activity) : n.activity || "")}</div></${tag}>`;
  }).join("");
  const W = 4000;
  return `<div class="canvas" id="canvas" tabindex="0" data-key="canvas" aria-label="Flow graph. Arrow keys pan, plus and minus zoom, 0 fits.">
    <div class="world" id="world">
      <svg width="${W}" height="${W}" style="left:-${W / 2}px;top:-${W / 2}px" viewBox="-${W / 2} -${W / 2} ${W} ${W}">
        <defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="#6b7586"/></marker>
        <marker id="arrh" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="#8ab4ff"/></marker></defs>
        ${edges}</svg>
      ${gboxes}${labels}${nodes}
    </div></div>`;
}

function focusSet(flow) {
  const f = S.focus[S.flowId]; if (!f) return null;
  const real = f.startsWith("grp:") ? flow.groups[f.slice(4)].members : [f];
  return new Set(real.flatMap(r => [r, ...closure(flow, r, "up"), ...closure(flow, r, "down")]));
}
function listRows(flow, filter) {
  const fs = focusSet(flow);
  return topo(flow).filter(id => !isStruct(flow.nodes[id])).filter(id => !fs || fs.has(id)).filter(id => filter !== "needs" || flow.nodes[id].status === "needs" || (flow.nodes[id].kind === "gate" && candidates(flow).length));
}
function renderList(flow) {
  const sel = S.selected[S.flowId], fs = focusSet(flow);
  const rows = topo(flow).filter(id => !fs || fs.has(id)).map(id => {
    const n = flow.nodes[id];
    if (isStruct(n)) return `<div class="lsep">${esc(n.title)}</div>`;
    const bl = blockers(flow, id);
    return `<button class="lrow${sel === id ? " sel" : ""}" data-act="select" data-id="${id}" data-key="l-${id}">
      <span><span class="t">${esc(n.title)}</span><br><span class="sub">${esc(n.activity || "")}</span></span>
      <span>${pill(n.status)}</span>
      <span class="sub">${esc(prov(n) || "—")}</span>
      <span class="sub">${n.status === "pending" && bl.length ? "Waits on " + bl.map(b => esc(nodeLabel(flow, b))).join(", ") : esc(n.next || "")}</span></button>`;
  }).join("");
  return `<div class="list" id="list">${fs ? `<p class="note">Showing the branch of ${esc(nodeLabel(flow, S.focus[S.flowId]))} only. <button class="link" data-act="focus" data-key="l-showall">Show all</button></p>` : ""}<div class="lhead"><span>Step (dependency order)</span><span>Status</span><span>Provider</span><span>Next</span></div>${rows}</div>`;
}

function usageBlock(n) {
  if (!n.usage) return `<dt>Usage</dt><dd>${n.provider === "adapter" ? "No model. External adapter." : "Not reported for this step."}</dd>`;
  const u = n.usage, bill = BILLING[n.provider];
  const cost = !u.min ? "Nothing used yet" : bill === "api" ? `$${u.usd.toFixed(2)} · reported by ${PROVIDERS[n.provider]} (API key)` : `No per-call charge · ${PROVIDERS[n.provider]} subscription. Not converted to $.`;
  return `<dt>Tokens</dt><dd>${kfmt(u.tin)} in · ${kfmt(u.tout)} out · ${kfmt(u.cache)} cache reads</dd>
    <dt>Model time</dt><dd>${u.min} min active</dd>
    <dt>Cost</dt><dd>${cost}</dd>`;
}
function findingCard(flow, f, extra = "") {
  const dup = dupSources(curFindings(flow).filter(x => x.seat !== f.seat || x.id === f.id)).filter(x => f.sources.includes(x.s) && x.seats.includes(f.seat));
  return `<div class="finding" data-finding="${f.id}">
    <div class="meta"><span class="mono">${f.id}</span>${badge(f.seat + " r" + f.seatRev)}${badge("finding r" + f.rev)}${f.delivered && f.delivered === f.rev ? badge("Delivered", "good") : f.delivered ? badge("Changed since delivery", "warn") : ""}${f.reassess ? badge("Reassess · " + f.reassess, "warn") : ""}${f.conflict && flow.findings[f.conflict] ? badge("Conflicts with " + f.conflict, "bad") : ""}${dup.length ? badge("Shared source " + dup.map(x => x.s).join(", "), "wait") : ""}</div>
    <div class="claim">${esc(f.claim)}</div>
    <div class="meta">Sources: ${f.sources.map(s => `<span class="mono" title="${esc(SOURCES[s])}">${s}</span>`).join(", ")} · Limits: ${esc(f.limits)}</div>${extra}</div>`;
}

function renderInspectorB(flow) {
  const id = S.selected[S.flowId];
  if (!id || (!flow.nodes[id] && !id.startsWith("grp:"))) return `<aside class="insp" aria-label="Inspector"><div class="insp-b empty">Select a step to see its brief, session, cost and next action.</div></aside>`;
  if (id.startsWith("grp:")) {
    const gid = id.slice(4), g = flow.groups[gid];
    return `<aside class="insp" aria-label="Inspector"><div class="insp-h"><span class="kind">Group (collapsed)</span><h2>${esc(g.label)}</h2>
      <div class="actions"><button class="btn primary" data-act="group" data-gid="${gid}" data-key="ins-expand">Expand group</button></div></div>
      <div class="insp-b"><div class="sect">Members</div><div class="chips">${g.members.filter(m => !isStruct(flow.nodes[m])).map(m => chipFor(flow, m)).join("")}</div></div></aside>`;
  }
  const n = flow.nodes[id], ws = WORKSPACES[flow.workspace];
  if (isStruct(n)) {
    const ins = preds(flow, id), outs = succs(flow, id);
    return `<aside class="insp" aria-label="Inspector"><div class="insp-h"><span class="kind">${n.kind === "fork" ? "Fork point" : "Join point"}</span><h2>${esc(n.title)}</h2></div>
      <div class="insp-b">${n.kind === "join" ? `<p class="note">Rule: every incoming branch must report before the next step starts.</p><div class="sect">Incoming</div><div class="chips">${ins.map(i => isStruct(flow.nodes[i]) ? `<span class="chip">${esc(flow.nodes[i].title)}</span>` : chipFor(flow, i)).join("")}</div>` : `<p class="note">Splits the work into ${outs.length} independent branches.</p><div class="sect">Branches</div><div class="chips">${outs.map(o => isStruct(flow.nodes[o]) ? `<span class="chip">${esc(flow.nodes[o].title)}</span>` : chipFor(flow, o)).join("")}</div>`}</div></aside>`;
  }
  if (n.kind === "gate") {
    const c = candidates(flow);
    return `<aside class="insp" aria-label="Inspector"><div class="insp-h"><span class="kind">Human gate</span><h2>${esc(n.title)}</h2>
      <div class="actions"><button class="btn primary" data-act="merge" data-key="ins-merge" ${c.length ? "" : 'disabled'}>Review merge (${c.length})</button></div>
      ${c.length ? "" : `<span class="note">No findings yet. Branches publish findings at checkpoints and at the end.</span>`}</div>
      <div class="insp-b"><p class="note">You can merge a subset at any time, also while branches still run. Each merge sends one message to ${esc(flow.origin.name)}.</p>
      <div class="sect">Merges sent</div>${flow.merges.length ? flow.merges.map(m => `<div class="ev"><time>${fmtT(m.at)}</time><span>Merge ${m.n}: ${m.accepted.join(", ") || "nothing accepted"}</span></div>`).join("") : `<p class="note">None yet.</p>`}</div></aside>`;
  }
  const bl = blockers(flow, id), ub = unblocks(flow, id), item = n.inbox && S.data.inbox.find(i => i.id === n.inbox && !i.resolved);
  const canConv = n.kind !== "delivery" && n.provider !== "adapter" && (n.agentId || n.kind === "origin");
  const canFork = flow === S.data.flows["fl-research"] && isSeat(n) && ["running", "done"].includes(n.status) && n.rev > 0;
  const focusOn = S.focus[S.flowId] === id;
  const tabs = ["overview", "brief", "evidence", "events"];
  const mine = curFindings(flow).filter(f => f.seat === id);
  let body = "";
  if (S.tab === "overview") {
    body = `${item ? `<div class="sect">Question for you</div><div class="qbox">${esc(item.question)}<div class="note" style="margin-top:4px">${esc(item.context)}</div></div>` : ""}
      ${n.wait && !(flow.template === "pipeline" && flow.sim) ? `<div class="sect">Wait</div><dl class="kv">
        <dt>Condition</dt><dd>${esc(n.wait.condition)}</dd><dt>Held by</dt><dd>${esc(n.wait.holder)}</dd>
        <dt>Queue position</dt><dd>${n.wait.queue ?? "Not reported by the lock service"}</dd>
        <dt>Last check</dt><dd>${fmtT(nextCheck(n.wait) - 2)} · lock still taken</dd><dt>Next check</dt><dd>${fmtT(nextCheck(n.wait))} (every ${n.wait.every})</dd>
        <dt>Model</dt><dd>None active. ${esc(n.wait.policy)}</dd></dl>` : ""}
      <div class="sect">Now</div><dl class="kv">
      <dt>Activity</dt><dd>${esc(n.activity || "—")}</dd><dt>Last change</dt><dd>${fmtT(n.lastChange)} · ${ago(n.lastChange)}</dd>
      <dt>Next</dt><dd>${esc(n.next || "—")}</dd>
      <dt>Model slot</dt><dd>${n.holdsSlot ? `Holding 1 of ${flow.max}` : n.status === "queued" ? "Waiting for a free slot" : "Not holding a slot"}</dd></dl>
      ${bl.length ? `<div class="sect">Waits on</div><div class="chips">${bl.map(b => chipFor(flow, b)).join("")}</div>` : ""}
      ${ub.length ? `<div class="sect">Unblocks</div><div class="chips">${ub.map(b => chipFor(flow, b)).join("")}</div>` : ""}
      <div class="sect">Seat</div><dl class="kv">
      <dt>Workspace</dt><dd>${wsTag(flow.workspace)} <span class="note">${esc(ws.project)}</span></dd>
      <dt>Role</dt><dd>${esc(n.role || "—")}</dd><dt>Provider</dt><dd>${esc(prov(n) || "—")}</dd>
      <dt>Agent</dt><dd class="mono">${esc(n.agentId || "not launched")}</dd><dt>Attempt</dt><dd>${n.attempt || "—"}</dd>
      ${n.forkedFrom ? `<dt>Forked from</dt><dd>${esc(n.forkedFrom)} · inherits ${n.inherited.length ? n.inherited.join(", ") : "no findings"}</dd>` : ""}
      ${n.kind === "origin" ? "" : usageBlock(n)}</dl>`;
  } else if (S.tab === "brief") {
    body = n.brief ? `<dl class="kv"><dt>Objective</dt><dd>${esc(n.brief.objective)}</dd><dt>Done when</dt><dd>${esc(n.brief.done)}</dd><dt>Context</dt><dd>r${flow.ctxRev} · ${flow.constraints.map(c => c.id).join(", ")} · ${flow.files.length} files</dd><dt>Reports to</dt><dd>${esc(flow.origin.name)} via your merge review</dd></dl>` : `<p class="note">No brief for this step.</p>`;
  } else if (S.tab === "evidence") {
    body = mine.length ? mine.map(f => findingCard(flow, f)).join("") : `<p class="note">No findings yet. Findings appear at checkpoints and when the seat reports.</p>`;
  } else {
    const tr = S.data.transcripts[`${S.flowId}/${id}`] || [];
    body = tr.length ? tr.map(m => `<div class="ev"><time>${fmtT(m.t)}</time><span>${m.who === "q" ? "Asked: " : m.who === "you" ? "You: " : ""}${esc(m.text)}</span></div>`).join("") : `<p class="note">No events yet.</p>`;
  }
  return `<aside class="insp" aria-label="Inspector">
    <div class="insp-h"><span class="kind">${n.kind === "origin" ? "Origin conversation" : n.kind === "delivery" ? "Delivery" : "Step"} · ${esc(flow.title)}</span>
      <h2>${esc(n.title)}</h2><div>${pill(n.status)}</div>
      <div class="actions">
        ${item ? `<button class="btn primary" data-act="conv" data-flow="${S.flowId}" data-id="${id}" data-key="ins-answer">Answer question</button>`
               : `<button class="btn${canConv ? " primary" : ""}" data-act="conv" data-flow="${S.flowId}" data-id="${id}" data-key="ins-conv" ${canConv ? "" : "disabled"}>Open conversation</button>`}
        ${canFork ? `<button class="btn" data-act="fork" data-id="${id}" data-key="ins-fork">Fork or follow up…</button>` : ""}
        <button class="btn" data-act="focus" data-id="${id}" data-key="ins-focus" aria-pressed="${focusOn}">${focusOn ? "Show all" : "Focus branch"}</button>
      </div>
      ${canConv ? "" : `<span class="note">${n.provider === "adapter" ? "Adapter step: no model conversation. See Events." : "Not started: no conversation yet."}</span>`}
    </div>
    <div class="tabs" role="tablist">${tabs.map(t => `<button role="tab" aria-selected="${S.tab === t}" data-act="tab" data-tab="${t}" data-key="tab-${t}">${t[0].toUpperCase() + t.slice(1)}${t === "evidence" && mine.length ? ` (${mine.length})` : ""}</button>`).join("")}</div>
    <div class="insp-b">${body}</div></aside>`;
}

function renderPopover() {
  const d = S.data;
  if (S.popover === "inbox") {
    const items = openInbox(d), rf = d.flows["fl-research"], mc = candidates(rf).length;
    const merge = mc ? `<div class="inb"><div class="route">${wsTag(rf.workspace)} › <b>${esc(rf.title)}</b> › <b>Merge preview</b></div>
      <div><b>Merge decision:</b> ${mc} finding${mc > 1 ? "s" : ""} ready from ${readySeats(rf).join(", ")}.</div>
      <div class="note">Goes to ${esc(rf.origin.name)} <span class="mono">${rf.origin.agentId}</span> only after your review.</div>
      <div class="actions"><button class="btn primary" data-act="merge" data-key="inb-merge">Review merge</button></div></div>` : "";
    return `<div class="pop" id="pop" role="dialog" aria-label="Inbox" style="right:12px;top:${popTop()}px">
      <h3>Inbox · ${items.length + (mc ? 1 : 0)} need${items.length + (mc ? 1 : 0) === 1 ? "s" : ""} you <button class="link" data-act="close-pop" data-key="pop-close">Close</button></h3>
      ${items.map(i => { const f = d.flows[i.flow], n = f.nodes[i.node], k = "inbox/" + i.id; return `<div class="inb">
        <div class="route">${wsTag(f.workspace)} › <b>${esc(f.title)}</b> › <b>${esc(i.node)}</b> · attempt ${i.attempt} · ${esc(PROVIDERS[n.provider])} <span class="mono">${esc(n.agentId)}</span> · question v${i.version}</div>
        <div><b>${esc(i.type)}:</b> ${esc(i.question)}</div>
        <div class="note">Asked ${fmtT(i.asked)} (${ago(i.asked)}) · Unblocks ${esc(i.unblocks)}</div>
        ${answerBox(i, "r-" + i.id, "inb-send-" + i.id)}
        <div class="actions"><button class="btn" data-act="conv" data-flow="${i.flow}" data-id="${i.node}" data-key="inb-open-${i.id}">Open conversation</button>
        <button class="btn" data-act="goto" data-flow="${i.flow}" data-id="${i.node}" data-key="inb-goto-${i.id}">Show in graph</button></div></div>`; }).join("")}
      ${merge}
      ${items.length || mc ? "" : `<div class="empty">Nothing needs you.<br>${allActive(d).length} model turns running.</div>`}</div>`;
  }
  if (S.popover === "capacity") {
    const act = allActive(d), q = allQueued(d), f = d.flows[S.flowId];
    const line = ({ fid, nid }) => { const fl = d.flows[fid], n = fl.nodes[nid]; return `<div class="inb"><div class="route">${wsTag(fl.workspace)} › <b>${esc(fl.title)}</b></div><div>${pill(n.status)} <b>${esc(nodeLabel(fl, nid))}</b> · ${esc(prov(n))}</div></div>`; };
    const waits = Object.entries(d.flows).flatMap(([fid, fl]) => Object.entries(fl.nodes).filter(([, n]) => n.status === "waiting").map(([nid, n]) => ({ fid, nid, n })));
    return `<div class="pop" id="pop" role="dialog" aria-label="Model capacity" style="right:110px;top:${popTop()}px">
      <h3>Models · ${act.length} running in all flows <button class="link" data-act="close-pop" data-key="pop-close">Close</button></h3>
      <div class="inb"><div>This flow runs at most <b>${f.max}</b> seat${f.max > 1 ? "s" : ""} at once.</div>
        ${f.phase === "running" && S.flowId === "fl-research" ? `<div class="stepper"><button data-act="max" data-delta="-1" data-key="cap-minus" aria-label="Lower the limit">−</button><b>${f.max}</b><button data-act="max" data-delta="1" data-key="cap-plus" aria-label="Raise the limit">+</button><span class="note">Takes effect at the next free slot. Running seats are never stopped.</span></div>` : ""}</div>
      ${act.map(line).join("") || `<div class="empty">No model is running.</div>`}
      ${q.length ? `<h3>Queued for a slot</h3>${q.map(line).join("")}` : ""}
      ${waits.length ? `<h3>External waits (no model slot)</h3>${waits.map(({ fid, n }) => `<div class="inb"><div class="route">${wsTag(d.flows[fid].workspace)} › <b>${esc(d.flows[fid].title)}</b></div><div>${pill("waiting")} ${esc(n.wait.condition)} · next check ${fmtT(nextCheck(n.wait))}</div></div>`).join("")}` : ""}</div>`;
  }
  return "";
}
function popTop() { const t = document.querySelector(".top"); return t ? t.getBoundingClientRect().bottom + 6 : 90; }

function linkify(text) { return esc(text).replace(/\[(F-[A-Za-z0-9]+-\d+)\]/g, (m, id) => `<button class="cite" data-act="cite" data-id="${id}" data-key="cite-${id}">${id}</button>`); }
function renderConv() {
  if (!S.conv) return "";
  const { flowId, nodeId } = S.conv, f = S.data.flows[flowId], isO = nodeId === "origin", n = f.nodes[nodeId], key = `${flowId}/${nodeId}`;
  const tr = S.data.transcripts[key] || [{ who: "sys", t: n.lastChange, text: "Simulated session. No earlier messages." }];
  const item = n.inbox && S.data.inbox.find(i => i.id === n.inbox && !i.resolved);
  const who = isO ? `${f.origin.name} · ${PROVIDERS[f.origin.provider]} ${f.origin.model}` : `${nodeLabel(f, nodeId)} · attempt ${n.attempt} · ${prov(n)}`;
  const agent = isO ? f.origin.agentId : n.agentId;
  const rt = S.conv.returnTo, rf = S.data.flows[rt.flowId];
  const verb = isO ? "Message" : item ? "Answer" : n.status === "running" ? "Follow-up (read after its current turn)" : "Follow-up";
  const cf = S.cite && S.data.flows[flowId].findings[S.cite];
  return `<div class="scrim" data-act="scrim"><div class="conv" role="dialog" aria-modal="true" aria-labelledby="convt">
    <div class="conv-h"><div class="top2"><b id="convt">${esc(isO ? f.origin.name : n.title)} <span class="note">· simulated conversation</span></b>
      <button class="btn" data-act="close-conv" data-key="conv-close">← Back to ${esc(rf.title.split(" · ")[0])}${rt.selected && (rf.nodes[rt.selected] || rt.selected.startsWith("grp:")) ? " · " + esc(nodeLabel(rf, rt.selected)) : ""}</button></div>
      <div class="route">${wsTag(f.workspace)} › <b>${esc(f.title)}</b> › <b>${esc(who)}</b> · <span class="mono">${esc(agent || "")}</span></div></div>
    <div class="conv-b" id="convb">${tr.map(m => m.who === "sys" ? `<div class="msg sys">${esc(m.text)}</div>` :
      `<div class="msg ${m.who === "you" ? "me" : m.who === "q" ? "q" : m.who === "flow" ? "flow" : ""}"><div class="who">${m.who === "you" ? "You" : m.who === "flow" ? `Flows · merge ${m.merge} receipt` : esc(isO ? f.origin.name : nodeLabel(f, nodeId))}${m.who === "q" ? " · question for you" : ""} · ${fmtT(m.t)}</div>
       <div style="white-space:pre-wrap">${m.who === "flow" ? linkify(m.text) : esc(m.text)}</div>
       ${m.who === "flow" && cf ? `<div class="citebox">${findingCard(f, cf)}<span class="note">${esc(cf.seat)} brief: ${esc(f.nodes[cf.seat].brief.objective)}</span></div>` : ""}
       ${m.proposal && f.phase === "proposal" ? `<div class="actions" style="margin-top:8px"><button class="btn primary" data-act="create-flow" data-key="conv-create">Create flow from this proposal</button></div>` : ""}</div>`).join("")}</div>
    <div class="conv-f">${item ? `<div class="to">Answer goes to <b>${esc(nodeLabel(f, nodeId))} · attempt ${n.attempt}</b> in ${wsTag(f.workspace)} <b>${esc(f.title)}</b> only.</div>${answerBox(item, "c-" + item.id, "conv-send")}<span class="note">Esc or Back returns you to where you were, unchanged.</span>` : `
      <div class="to">${verb} goes to <b>${esc(isO ? f.origin.name : nodeLabel(f, nodeId) + " · attempt " + n.attempt)}</b> in ${wsTag(f.workspace)} <b>${esc(f.title)}</b> only.</div>
      <div class="compose"><label class="sr" for="convin">${verb}</label>
        <textarea id="convin" data-key="conv-in" data-draft="${key}" placeholder="${item ? "e.g. Count them separately, as low-price demand" : "Write a message"}">${esc(S.drafts[key] || "")}</textarea>
        <button class="btn primary" data-act="send" data-key="conv-send" ${S.drafts[key]?.trim() ? "" : 'disabled'}>Send</button></div>
      <span class="note">${S.drafts[key]?.trim() ? "" : "Write a message to enable Send. "}Esc or Back returns you to where you were, unchanged.</span>`}
    </div></div></div>`;
}

/* ---- plan view ---- */
function renderPlan(flow) {
  const seats = Object.entries(flow.nodes).filter(([, n]) => isSeat(n));
  const active = seats.filter(([, n]) => !n.removed);
  const pkg = `Goal: ${flow.goal}
Completion: ${flow.completion}
Constraints (context r${flow.ctxRev}):
${flow.constraints.map(c => `  ${c.id}  ${c.text}`).join("\n")}
Files (immutable references):
${flow.files.map(f => `  ${f.path}  ${f.digest}`).join("\n")}
Each seat also gets: its objective, its done predicate, and its destination (your merge review).`;
  const sel = (id, field, opts, val) => `<select data-plan="${id}" data-field="${field}" data-key="p-${id}-${field}">${opts.map(o => `<option${o === val ? " selected" : ""} value="${o}">${esc(PROVIDERS[o] || o)}</option>`).join("")}</select>`;
  return `<div class="plan" id="plan">
    <div class="preview">${renderGraph(flow, { preview: true })}</div>
    <div class="card"><h3>Goal and completion test <span class="note">from Main chat · 14:19</span></h3>
      <div>${esc(flow.goal)}</div><div class="note">Done when: ${esc(flow.completion)}</div></div>
    <div class="card"><h3>Shared context package <span class="note">every seat gets exactly this</span></h3><pre class="pkg">${esc(pkg)}</pre></div>
    <div class="card"><h3>Seats <span class="note">${active.length} of ${seats.length} active · edits change the draft only</span></h3>
      <div class="seats">${seats.map(([id, n]) => `<div class="seat${n.removed ? " removed" : ""}" data-seat="${id}">
        <div class="hd"><b>${esc(n.title)}</b><button class="btn" data-act="plan-remove" data-id="${id}" data-key="p-${id}-rm">${n.removed ? "Restore" : "Remove"}</button></div>
        ${n.removed ? `<span class="note">Removed from this plan. Restore brings back its brief and settings.</span>` : `
        <label class="field"><span class="note">Objective</span><textarea data-plan="${id}" data-field="objective" data-key="p-${id}-obj" rows="2">${esc(n.brief.objective)}</textarea></label>
        <div class="trio"><label>Provider ${sel(id, "provider", ["claude", "codex"], n.provider)}</label><label>Model ${sel(id, "model", MODELS[n.provider], n.model)}</label><label>Profile ${sel(id, "profile", PROFILES, n.profile)}</label></div>
        <span class="note">Done when: ${esc(n.brief.done)}</span>
        <span class="note">Billing: ${BILLING[n.provider] === "api" ? "API key, cost reported per call" : "subscription, tokens shown, no $ figure"}</span>`}</div>`).join("")}</div>
      <div><button class="btn" data-act="add-reviewer" data-key="p-addrev" ${flow.nodes.R2 && !flow.nodes.R2.removed ? 'disabled' : ""}>+ Add second reviewer</button>
      ${flow.nodes.R2 && !flow.nodes.R2.removed ? `<span class="note"> Review 2 is in the plan.</span>` : ""}</div></div>
    <div class="card"><h3>Limits and gates</h3>
      <div class="stepper">Max seats at once <button data-act="max" data-delta="-1" data-key="p-max-minus" aria-label="Fewer at once" ${flow.max <= 1 ? "disabled" : ""}>−</button><b data-key="p-max">${flow.max}</b><button data-act="max" data-delta="1" data-key="p-max-plus" aria-label="More at once" ${flow.max >= 4 ? "disabled" : ""}>+</button>
        <span class="note">${active.filter(([id]) => !["R1", "R2"].includes(id)).length > flow.max ? `${active.filter(([id]) => !["R1", "R2"].includes(id)).length - flow.max} branch(es) will queue.` : "No branch will queue."}</span></div>
      <div class="note">External effects: none. First human gate: the merge preview, before anything reaches Main chat.</div></div>
    <div class="card"><h3>Presets</h3>
      <div class="compose"><label class="sr" for="presetname">Preset name</label><input type="text" id="presetname" data-draft="preset" data-key="p-preset" placeholder="Preset name, e.g. Research · 3 branches" value="${esc(S.drafts.preset || "")}">
      <button class="btn" data-act="save-preset" data-key="p-save">Save as preset</button></div>
      ${S.data.presets.length ? `<div class="chips">${S.data.presets.map((p, i) => `<button class="chip" data-act="apply-preset" data-index="${i}" data-key="p-apply-${i}">Apply “${esc(p.name)}”</button>`).join("")}</div>` : `<span class="note">No presets saved yet.</span>`}</div>
    <div class="runbar"><b>Draft plan${flow.edited ? " · edited" : ""}</b><span class="note">Run freezes it as plan r1. ${active.length} seats · max ${flow.max} at once.</span><span class="spacer"></span>
      <button class="btn primary" data-act="run" data-key="p-run" ${active.filter(([id]) => !["R1", "R2"].includes(id)).length ? "" : "disabled"}>Run plan r1</button>
      ${active.filter(([id]) => !["R1", "R2"].includes(id)).length ? "" : `<span class="note">Restore at least one branch to run.</span>`}</div>
  </div>`;
}
function renderProposal(flow) {
  const msg = S.data.transcripts["fl-research/origin"].find(m => m.proposal);
  return `<div class="plan"><div class="card proposal"><h3>Main chat proposed a plan <span class="note">${fmtT(msg.t)} · ${esc(flow.origin.agentId)}</span></h3>
    <div>${esc(msg.text)}</div>
    <div class="note">Creating a flow reads this structured proposal. You do not copy any text.</div>
    <div class="actions"><button class="btn primary" data-act="create-flow" data-key="create-flow">Create flow from proposal</button>
    <button class="btn" data-act="open-origin" data-key="prop-origin">Open Main chat</button></div></div></div>`;
}

/* ---- dialogs ---- */
function renderDialogB() {
  const dl = S.dialog; if (!dl) return "";
  const f = S.data.flows["fl-research"];
  if (dl.kind === "fork") {
    const src = f.nodes[dl.seat], mine = curFindings(f).filter(x => x.seat === dl.seat);
    const kept = Object.keys(dl.evidence).filter(k => dl.evidence[k]);
    const isFork = dl.mode === "fork";
    const handoff = isFork ? dl.children.map(c => `To ${c.id} (${PROVIDERS[c.provider]} ${c.model}, new session):
  Goal: ${c.title.split(" · ")[1]}
  Inherited evidence: ${kept.length ? kept.map(k => `${k}@r${f.findings[k].rev}`).join(", ") : "none"}
  Context: r${f.ctxRev} (${f.constraints.map(x => x.id).join(", ")})
  Not inherited: ${dl.seat}'s transcript, other findings
  Report to: your merge review`).join("\n\n") : "";
    return `<div class="scrim" data-act="dscrim"><div class="dlg" role="dialog" aria-modal="true" aria-label="Fork or follow up">
      <div class="dlg-h"><b>${esc(src.title)} · ${isFork ? "fork into new tasks" : "follow up in the same session"}</b>
        <div class="seg" role="group" aria-label="Mode"><button aria-pressed="${isFork}" data-act="dset" data-k="mode" data-v="fork" data-key="d-mode-fork">Fork</button><button aria-pressed="${!isFork}" data-act="dset" data-k="mode" data-v="follow" data-key="d-mode-follow">Follow up</button></div></div>
      <div class="dlg-b">${isFork ? `<div>
        <div class="sect">New tasks</div>
        ${dl.children.map((c, i) => `<div class="seat"><b>${esc(c.title)}</b><div class="trio">
          <label>Provider <select data-dchild="${i}" data-field="provider" data-key="d-c${i}-prov">${["claude", "codex"].map(o => `<option value="${o}"${o === c.provider ? " selected" : ""}>${PROVIDERS[o]}</option>`).join("")}</select></label>
          <label>Model <select data-dchild="${i}" data-field="model" data-key="d-c${i}-model">${MODELS[c.provider].map(o => `<option${o === c.model ? " selected" : ""}>${o}</option>`).join("")}</select></label>
          <label>Profile <select data-dchild="${i}" data-field="profile" data-key="d-c${i}-prof">${PROFILES.map(o => `<option${o === c.profile ? " selected" : ""}>${o}</option>`).join("")}</select></label></div>
          <span class="note">${c.provider !== src.provider ? `Provider differs from ${dl.seat} (${PROVIDERS[src.provider]}). A provider change always opens a new session.` : "New session on the same provider."}</span></div>`).join("")}
        <div class="sect">Evidence to inherit from ${dl.seat} r${src.rev}</div>
        ${mine.map(x => `<label class="opt"><input type="checkbox" data-devidence="${x.id}" data-key="d-ev-${x.id}" ${dl.evidence[x.id] ? "checked" : ""}><span><span class="mono">${x.id}</span> r${x.rev} · ${esc(x.claim)}</span></label>`).join("") || `<p class="note">${dl.seat} has no findings yet.</p>`}
        </div><div><div class="sect">Handoff preview · exactly what each new session receives</div><pre class="pkg" data-key="d-handoff">${esc(handoff)}</pre>
        <div class="sect">Fork vs follow up</div><p class="note">Fork: new tasks and new agents. They get only the evidence you tick. ${dl.seat} keeps running. The graph gets new child nodes.</p><p class="note">Follow up: the same agent ${esc(src.agentId)} with its full context. It is a new attempt, not a new node.</p></div>`
      : `<div>${followBox(dl)}</div>
        <div><div class="sect">Goes to</div><dl class="kv"><dt>Agent</dt><dd class="mono">${esc(src.agentId)}</dd><dt>Session</dt><dd>Same session, full context kept</dd><dt>Attempt</dt><dd>${src.status === "running" ? `${src.attempt}, read after the current turn` : `${src.attempt + 1} (new attempt)`}</dd><dt>Graph</dt><dd>No new node</dd></dl></div>`}
      </div>
      <div class="dlg-f"><button class="btn" data-act="dclose" data-key="d-cancel">Cancel</button><span class="spacer"></span>
        ${isFork ? `<button class="btn primary" data-act="fork-confirm" data-key="d-fork">Fork into ${dl.children.map(c => c.id).join(" and ")}</button>`
                 : `<button class="btn primary" data-act="follow-confirm" data-key="d-followsend" ${followTextOf(dl) ? "" : "disabled"}>Send follow-up</button>${followTextOf(dl) ? "" : `<span class="note">Pick a suggestion or write a message first.</span>`}`}</div></div></div>`;
  }
  if (dl.kind === "constraint") {
    const text = (dl.text || "").trim(), tag = (CONSTRAINT_SUGGESTIONS.find(c => c.text === text) || {}).tag;
    const hit = curFindings(f).filter(x => tag && x.tags.includes(tag));
    const running = Object.entries(f.nodes).filter(([, n]) => isSeat(n) && n.status === "running").map(([id]) => id);
    const seatsHit = [...new Set(hit.map(x => x.seat))];
    return `<div class="scrim" data-act="dscrim"><div class="dlg" role="dialog" aria-modal="true" aria-label="Add constraint">
      <div class="dlg-h"><b>Add a constraint mid-run · becomes C${f.constraints.length + 1}, context r${f.ctxRev + 1}</b></div>
      <div class="dlg-b"><div>
        <label class="field"><span class="note">Constraint</span><input type="text" data-dfield="text" data-key="d-ctext" value="${esc(dl.text || "")}" placeholder="e.g. Exclude buyers outside the EU"></label>
        <div class="chips" style="margin-top:8px">${CONSTRAINT_SUGGESTIONS.map((c, i) => `<button class="chip" data-act="dset" data-k="text" data-v="${esc(c.text)}" data-key="d-sug-${i}">${esc(c.text)}</button>`).join("")}</div>
        <div class="sect">Current constraints</div>${f.constraints.map(c => `<div class="note"><b>${c.id}</b> ${esc(c.text)} · r${c.rev}</div>`).join("")}</div>
        <div><div class="sect">Preview · what changes</div>${text ? `
          ${hit.length ? hit.map(x => findingCard(f, x, `<span class="note">Will be marked Reassess. Its evidence is kept.</span>`)).join("") : `<p class="note">No tagged conclusion matches this text. Nothing is marked Reassess.</p>`}
          <p class="note">Affected branches: ${seatsHit.length ? seatsHit.join(", ") : "none"}. Running seats that get the constraint after their current turn: ${running.join(", ") || "none"}.</p>
          <p class="note">Completed evidence is never deleted. Already-delivered conclusions stay in Main chat. A later merge shows them as reassessed.</p>` : `<p class="note">Type a constraint or pick a suggestion to preview its effect.</p>`}</div></div>
      <div class="dlg-f"><button class="btn" data-act="dclose" data-key="d-cancel">Cancel</button><span class="spacer"></span>
        <button class="btn primary" data-act="constraint-confirm" data-key="d-cadd" ${text ? "" : "disabled"}>Add constraint</button>${text ? "" : `<span class="note">Write a constraint first.</span>`}</div></div></div>`;
  }
  if (dl.kind === "merge") {
    const stale = isStale(f, dl), m = composeMerge(f, dl);
    const bySeat = {}; m.list.forEach(x => (bySeat[x.seat] ||= []).push(x));
    const hidden = curFindings(f).filter(x => x.delivered === x.rev).length;
    const deferredBefore = id => f.findings[id].decision?.d === "defer";
    const changes = Object.entries(dl.basis).filter(([s, r]) => f.nodes[s].rev !== r).map(([s, r]) => `${s} r${r} → r${f.nodes[s].rev}`);
    const open = Object.entries(f.nodes).filter(([id, n]) => isSeat(n) && !n.removed && dl.basis[id] === undefined && !["R1", "R2"].includes(id) && n.status !== "done");
    const dups = dupSources(m.list);
    return `<div class="scrim" data-act="dscrim"><div class="dlg" role="dialog" aria-modal="true" aria-label="Merge preview" style="width:1080px">
      <div class="dlg-h"><b>Merge preview · merge ${f.merges.length + 1}</b><span class="note">Basis: ${Object.entries(dl.basis).map(([s, r]) => `${s} r${r}`).join(", ") || "nothing"}${hidden ? ` · ${hidden} finding(s) already delivered are hidden` : ""}</span></div>
      ${stale ? `<div class="stale" style="margin:10px 16px 0" role="alert"><b>Preview is stale.</b> ${esc(changes.join(", "))} changed after you opened it. <button class="btn" data-act="merge-refresh" data-key="m-refresh">Refresh preview</button></div>` : ""}
      ${dl.refreshed && !stale ? `<div class="note" style="margin:10px 16px 0">Preview refreshed. Revised findings are marked “finding r2”.</div>` : ""}
      <div class="dlg-b"><div>
        ${open.length ? `<p class="note">Not in this merge: ${open.map(([id, n]) => `${id} (${STATUS[n.status].label.toLowerCase()})`).join(", ")}. They stay open for a later merge.</p>` : ""}
        ${dups.length ? `<p class="note">Duplicate sources across branches: ${dups.map(x => `<b>${x.s}</b> (${x.seats.join(" and ")})`).join(", ")}. Counted once.</p>` : ""}
        ${Object.entries(bySeat).map(([s, list]) => `<div class="sect">${s} · r${dl.basis[s]} · ${STATUS[f.nodes[s].status].label}</div>${list.map(x => findingCard(f, x, `<div class="meta">${deferredBefore(x.id) ? badge("Deferred in merge " + f.findings[x.id].decision.merge, "warn") : ""}
          <div class="disp" role="group" aria-label="Decision for ${x.id}">${["accept", "defer", "reject", "challenge"].map(dd => `<button aria-pressed="${(dl.disp[x.id] || "accept") === dd}" data-act="disp" data-id="${x.id}" data-d="${dd}" data-key="m-${x.id}-${dd}">${dd[0].toUpperCase() + dd.slice(1)}</button>`).join("")}</div></div>${challengeBox(dl, x)}`)).join("")}`).join("") || `<p class="note">Nothing new to merge.</p>`}
      </div><div>
        <div class="sect">Destination</div><dl class="kv"><dt>To</dt><dd>${esc(f.origin.name)} · ${PROVIDERS[f.origin.provider]} <span class="mono">${f.origin.agentId}</span></dd><dt>Workspace</dt><dd>${wsTag(f.workspace)}</dd><dt>Delivery</dt><dd>${f.origin.state === "idle" ? "Main chat is idle. Sends now as one message." : "Main chat is busy. Queued, then rechecked."}</dd></dl>
        <div class="sect">Exact outgoing message</div><pre class="outgoing" data-key="m-out">${esc(m.text)}</pre>
        <p class="note">Worker transcripts are not attached. Citations link back to the findings.</p></div></div>
      <div class="dlg-f"><button class="btn" data-act="dclose" data-key="d-cancel">Cancel</button><span class="spacer"></span>
        ${stale ? `<span class="note">Refresh the stale preview to send.</span>` : ""}
        <button class="btn primary" data-act="merge-send" data-key="m-send" ${stale || !m.list.length ? "disabled" : ""}>Send to ${esc(f.origin.name)}</button></div></div></div>`;
  }
  return "";
}

function renderNarrow(flow) {
  if (flow.phase === "proposal") return renderProposal(flow);
  if (flow.phase === "plan") return renderPlan(flow);
  if (flow.phase === "ready") return readyView(flow);
  const filt = S.narrow.filter, ids = listRows(flow, filt), needsN = listRows(flow, "needs").length;
  const cards = ids.map(id => { const n = flow.nodes[id], bl = blockers(flow, id); return `<button class="ncard" data-act="nopen" data-id="${id}" data-key="nc-${id}">
    <span>${pill(n.kind === "gate" && candidates(flow).length ? "needs" : n.status)}</span><span class="t">${esc(n.title)}</span>
    <span class="sub">${esc(n.status === "pending" && bl.length ? "Waits on " + bl.map(b => nodeLabel(flow, b)).join(", ") : n.activity || "")}</span>
    <span class="sub">${esc(prov(n))}</span></button>`; }).join("") || `<div class="empty">Nothing in this flow needs you.</div>`;
  return `<div class="flowhead"><div class="flowtitle"><h1>${esc(flow.title)}</h1><span>${wsTag(flow.workspace)} ${esc(flowSummary(flow))}</span></div>${whyBanner(flow)}${headButtons(flow)}${pipelineStrip(flow)}</div>
    <div class="ncards" id="ncards"><div class="nfilter" role="group" aria-label="Filter">
      <button class="tb" aria-pressed="${filt === "all"}" data-act="nfilter" data-f="all" data-key="nf-all">All steps</button>
      <button class="tb" aria-pressed="${filt === "needs"}" data-act="nfilter" data-f="needs" data-key="nf-needs">Needs you (${needsN})</button>${S.focus[S.flowId] ? `<button class="tb" aria-pressed="true" data-act="focus" data-key="nf-focus">Branch of ${esc(nodeLabel(flow, S.focus[S.flowId]))} ✕</button>` : ""}</div>${cards}</div>
    ${S.narrow.detail ? `<div class="ndetail" role="dialog" aria-label="Step detail"><div class="nback"><button class="btn" data-act="nback" data-key="nback">← Back to list</button></div>${renderInspector(flow)}</div>` : ""}`;
}
function headButtons(flow) {
  if (flow !== S.data.flows["fl-research"] || flow.phase !== "running") return "";
  const c = candidates(flow).length, cost = flowCost(flow);
  return `<div class="headbtns"><button class="tb" data-act="merge" data-key="h-merge" ${c ? "" : 'disabled'}>Review merge (${c})</button>
    <button class="tb" data-act="constraint" data-key="h-constraint">Add constraint</button>
    <span class="cost">Cost so far: <b>$${cost.usd.toFixed(2)}</b> API-reported · <b>${kfmt(cost.sub)}</b> tokens on subscription · <b>${cost.min}</b> model-min</span>
    ${c ? "" : `<span class="note">Merge opens when a branch publishes findings.</span>`}</div>`;
}

function render() {
  CLOCK = S.data.clock;
  const app = document.getElementById("app");
  const focusKey = document.activeElement?.dataset?.key;
  const selStart = document.activeElement?.selectionStart;
  const flow = viewFlow(), narrow = isNarrow();
  const listScroll = document.getElementById("list")?.scrollTop, planScroll = document.getElementById("plan")?.scrollTop;
  const vp = S.viewports[S.flowId], zoomPct = vp ? Math.round(vp.scale * 100) : 100;
  const sel = S.selected[S.flowId];
  const selGroups = sel && !sel.startsWith("grp:") && flow.nodes[sel] ? groupsOf(flow, sel).sort((a, b) => flow.groups[a].members.length - flow.groups[b].members.length) : [];
  const grpTarget = sel?.startsWith("grp:") ? sel.slice(4) : selGroups[0];
  const focusOn = !!S.focus[S.flowId];
  const rf = S.data.flows["fl-research"];
  const canRevise = rf.nodes.B1.rev > 0 && !rf.nodes.B1.revised && S.dialog?.kind === "merge" && S.dialog.basis.B1 !== undefined;
  document.body.classList.toggle("narrow", narrow);
  requestAnimationFrame(() => { const dm = document.querySelector(".demo"); if (dm) document.documentElement.style.setProperty("--demoh", dm.offsetHeight + "px"); });
  const center = flow.phase === "ready" ? readyView(flow) : flow.phase === "proposal" ? renderProposal(flow) : flow.phase === "plan" ? renderPlan(flow) : `
        ${S.view === "graph" ? renderGraph(flow) : renderList(flow)}`;
  app.innerHTML = `
    <div class="demo" role="region" aria-label="Simulation controls"><b>SIMULATION</b><span>Not product UI · all data, agents, jobs and costs are fake</span>
      <span>Clock <b data-key="clock">${fmtT(S.data.clock)}</b></span>
      ${(() => { const pf = S.data.flows["fl-release"], ps = pf.sim, live = pf.phase === "running", anyRun = live || pf.phase === "finished" || rf.phase === "running";
   const dis = r => r ? `disabled title="${r}"` : "";
   const compete = !live ? "Start the pipeline first" : pf.nodes.watch.status !== "done" ? "Wait until #4821 finishes" : ["running", "done"].includes(pf.nodes.deploy.status) ? "Flows already holds the lease" : "";
   return `<span class="grp">Time <button data-act="tick" data-key="tick" ${dis(anyRun ? "" : "Start a flow first")}>+10 min</button><button data-act="adv" data-m="30" data-key="adv30" ${dis(anyRun ? "" : "Start a flow first")}>+30 min</button><button data-act="adv" data-m="60" data-key="adv60" ${dis(anyRun ? "" : "Start a flow first")}>+1 h</button></span>
   <span class="grp">Faults <button data-act="conn" data-key="f-conn" aria-pressed="${!!S.disconnected}">${S.disconnected ? "Reconnect" : "Disconnect"}</button><button data-act="telemetry" data-key="f-tel" aria-pressed="${ps.telemetry === "lost"}" ${dis(live ? "" : "Start the pipeline first")}>${ps.telemetry === "lost" ? "Restore telemetry" : "Lose telemetry"}</button><button data-act="compete" data-key="f-lock" ${dis(compete)}>Competing lock holder</button><button data-act="failval" data-key="f-val" aria-pressed="${ps.failValidation}" ${dis(live && !["done", "failed"].includes(pf.nodes.validate.status) ? "" : "Only before validation")}>${ps.failValidation ? "Validation will fail ✓" : "Fail validation"}</button><button data-act="replay-event" data-key="f-replay" ${dis(ps.completionSeq ? "" : "No completion event yet")}>Replay completion event</button></span>
   <span class="grp">State <button data-act="export" data-key="exp">Export JSON</button><button data-act="import" data-key="imp">Import JSON</button><input type="file" id="importfile" accept="application/json" hidden></span>`; })()}
      <button data-act="replay" data-key="replay" ${S.data.lastReply ? "" : 'disabled title="Send a reply first"'}>Replay last reply (duplicate)</button>
      <button data-act="revise" data-key="revise" ${canRevise ? "" : 'disabled title="Open a merge preview that includes B1"'}>B1 source changes</button>
      <span class="sep"></span>
      <label>Scenario <select data-key="scenario" id="scenario"><option value="pipeline"${S.scenario === "pipeline" ? " selected" : ""}>Pipeline · 4 h (C walkthrough)</option><option value="fresh"${S.scenario === "fresh" ? " selected" : ""}>Research · fresh (B walkthrough)</option><option value="midrun"${S.scenario === "midrun" ? " selected" : ""}>Mid-run at 14:50</option><option value="empty"${S.scenario === "empty" ? " selected" : ""}>Empty inbox</option></select></label>
      <button data-act="reset" data-key="reset">Reset demo</button></div>
    ${renderTop()}
    ${S.disconnected ? `<div class="stale" role="alert" style="margin:8px 12px 0">Disconnected from the daemon at ${fmtT(S.disconnected.at)}. The pipeline view shows the last known state. The daemon keeps monitoring.</div>` : ""}
    <div class="main">${narrow ? `<div class="center">${renderNarrow(flow)}</div>` : `
      <section class="center" aria-label="Flow">
        <div class="flowhead">
          <div class="flowtitle"><h1>${esc(flow.title)}</h1><span>${wsTag(flow.workspace)} ${flow.started ? "started " + fmtT(flow.started) + " · " : ""}${flow.phase === "running" ? "plan r" + flow.planRev + " · context r" + flow.ctxRev + " · " : ""}${esc(flowSummary(flow))}</span></div>
          ${flow.phase === "proposal" ? "" : whyBanner(flow)}
          ${headButtons(flow)}${pipelineStrip(flow)}
          ${["running", "finished"].includes(flow.phase) ? `<div class="toolbar" role="toolbar" aria-label="View controls">
            <div class="seg" role="group" aria-label="View"><button aria-pressed="${S.view === "graph"}" data-act="view" data-view="graph" data-key="v-graph">Graph</button><button aria-pressed="${S.view === "list"}" data-act="view" data-view="list" data-key="v-list">List</button></div>
            ${S.view === "graph" ? `<button class="tb" data-act="fit" data-key="fit">Fit</button>
            <button class="tb" data-act="zoom" data-f="0.8" data-key="zout" aria-label="Zoom out">−</button><span class="zoomv" aria-live="polite">${zoomPct}%</span><button class="tb" data-act="zoom" data-f="1.25" data-key="zin" aria-label="Zoom in">+</button>
            <button class="tb" data-act="focus" data-id="${sel || ""}" data-key="tb-focus" aria-pressed="${focusOn}" ${sel || focusOn ? "" : 'disabled title="Select a step first"'}>${focusOn ? "Show all" : "Focus branch"}</button>
            <button class="tb" data-act="group" data-gid="${grpTarget || ""}" data-key="tb-group" ${grpTarget ? "" : `disabled title="${sel ? "The selected step is in no group" : "Select a step inside a group"}"`}>${grpTarget ? (sel?.startsWith("grp:") ? "Expand" : "Collapse") + " group · " + esc(flow.groups[grpTarget].label) : "Collapse group"}</button>
            <span class="hint">${!sel && !focusOn ? "Select a step to focus its branch · " : ""}${grpTarget ? "" : sel ? "This step is in no group · " : ""}Drag or scroll to pan · pinch or ⌘-scroll to zoom · dashed purple edge = forked from</span>` : `<span class="hint">Same steps as the graph, in dependency order.</span>`}
          </div>` : ""}
        </div>
        ${center}
      </section>
      ${["running", "finished"].includes(flow.phase) ? renderInspector(flow) : ""}`}
    </div>
    ${renderPopover()}${renderConv()}${renderDialog()}
    ${S.toast ? `<div class="toast" role="status">${esc(S.toast)}</div>` : ""}`;
  const pv = document.querySelector(".preview #canvas");
  if (pv) { const fl = S.data.flows[S.flowId], vg = visibleGraph(fl, []), pos = layout(vg, fl); const v = fitViewport(Object.values(pos), pv.clientWidth, pv.clientHeight); document.getElementById("world").style.transform = `translate(${v.tx}px,${v.ty}px) scale(${v.scale})`; pv.removeAttribute("tabindex"); }
  else if (!narrow && S.view === "graph" && ["running", "finished"].includes(flow.phase)) {
    if (!S.viewports[S.flowId]) requestAnimationFrame(() => doFit(true)); else applyTransform();
  }
  if (listScroll != null && document.getElementById("list")) document.getElementById("list").scrollTop = listScroll;
  if (planScroll != null && document.getElementById("plan")) document.getElementById("plan").scrollTop = planScroll;
  if (narrow && !S.narrow.detail && document.getElementById("ncards") && render.restoreNarrow) { document.getElementById("ncards").scrollTop = S.narrow.scroll; render.restoreNarrow = false; }
  const want = render.focusNext || focusKey; render.focusNext = null;
  if (want) { const el = app.querySelector(`[data-key="${CSS.escape(want)}"]`); if (el) { el.focus({ preventScroll: true }); if (selStart != null && el.setSelectionRange && el.value != null) try { el.setSelectionRange(selStart, selStart); } catch (e) {} } }
  if (S.conv && !S.dialog) { const b = document.getElementById("convb"); if (!S.cite) b.scrollTop = b.scrollHeight; if (!app.querySelector(".conv").contains(document.activeElement)) app.querySelector(".conv .optbtn, #convin").focus(); }
  if (S.dialog && !app.querySelector(".dlg").contains(document.activeElement)) app.querySelector(".dlg button, .dlg input, .dlg textarea").focus();
}

/* ============================== CANVAS INPUT ============================== */
function currentRects() {
  const flow = S.data.flows[S.flowId], vg = visibleGraph(flow, S.collapsed[S.flowId] || []), pos = layout(vg, flow);
  const f = S.focus[S.flowId];
  if (f && vg.nodes[f]) {
    const realId = f.startsWith("grp:") ? flow.groups[f.slice(4)].members[0] : f;
    const rel = new Set([f, ...[...closure(flow, realId, "up"), ...closure(flow, realId, "down")].map(vg.rep)]);
    return [...rel].filter(id => pos[id]).map(id => pos[id]);
  }
  return Object.values(pos);
}
function doFit(initial) {
  const c = document.getElementById("canvas"); if (!c || c.closest(".preview")) return;
  let vp = fitViewport(currentRects(), c.clientWidth, c.clientHeight);
  if (initial && vp.scale < 0.8) {
    const flow = S.data.flows[S.flowId], vg = visibleGraph(flow, S.collapsed[S.flowId] || []), pos = layout(vg, flow);
    const order = ["needs", "running", "waiting", "queued"];
    const id = S.selected[S.flowId] || order.map(st => topo(flow).find(i => flow.nodes[i].status === st)).find(Boolean);
    const r = pos[vg.rep(id)] || Object.values(pos)[0], scale = 0.8, left = 40 - bounds(Object.values(pos)).x * scale;
    const tx = (r.x + r.w) * scale + left < c.clientWidth - 40 ? left : c.clientWidth / 2 - (r.x + r.w / 2) * scale;
    vp = { scale, tx, ty: c.clientHeight / 2 - (r.y + r.h / 2) * scale };
  }
  dispatch({ type: "VIEWPORT", flowId: S.flowId, vp });
}
function applyTransform() {
  const w = document.getElementById("world"), vp = S.viewports[S.flowId]; if (!w || !vp) return;
  w.style.transform = `translate(${vp.tx}px,${vp.ty}px) scale(${vp.scale})`;
}
function zoomAt(f, cx, cy) {
  const vp = S.viewports[S.flowId]; if (!vp) return;
  const scale = Math.max(0.25, Math.min(2.5, vp.scale * f)), k = scale / vp.scale;
  dispatch({ type: "VIEWPORT", flowId: S.flowId, vp: { scale, tx: cx - (cx - vp.tx) * k, ty: cy - (cy - vp.ty) * k } });
}
function pan(dx, dy) { const vp = S.viewports[S.flowId]; if (vp) dispatch({ type: "VIEWPORT", flowId: S.flowId, vp: { ...vp, tx: vp.tx + dx, ty: vp.ty + dy } }); }

let drag = null;
document.addEventListener("pointerdown", e => {
  const c = e.target.closest("#canvas"); if (!c || c.closest(".preview") || e.target.closest("button")) return;
  const vp = S.viewports[S.flowId]; drag = { x: e.clientX, y: e.clientY, vp }; c.classList.add("dragging"); c.setPointerCapture(e.pointerId);
});
document.addEventListener("pointermove", e => {
  if (!drag || !drag.vp) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  S = { ...S, viewports: { ...S.viewports, [S.flowId]: { ...drag.vp, tx: drag.vp.tx + dx, ty: drag.vp.ty + dy } } }; applyTransform();
});
document.addEventListener("pointerup", () => { if (!drag) return; drag = null; document.getElementById("canvas")?.classList.remove("dragging"); render(); });
document.addEventListener("wheel", e => {
  const c = e.target.closest("#canvas"); if (!c || c.closest(".preview")) return; e.preventDefault();
  const r = c.getBoundingClientRect();
  if (e.ctrlKey || e.metaKey) zoomAt(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX - r.left, e.clientY - r.top);
  else pan(-e.deltaX, -e.deltaY);
}, { passive: false });

/* ============================== EVENTS ============================== */
let lastClick = { id: null, t: 0 };
function openFork(id, key) {
  const f = S.data.flows["fl-research"], src = f.nodes[id];
  const children = clone(FORK_PRESETS[id] || [{ id: id + "a", title: `${id}a · ${src.title.split(" · ")[1]} (part 1)`, provider: src.provider, model: src.model, profile: src.profile }, { id: id + "b", title: `${id}b · ${src.title.split(" · ")[1]} (part 2)`, provider: src.provider, model: src.model, profile: src.profile }]);
  const evidence = {}; curFindings(f).filter(x => x.seat === id).forEach(x => evidence[x.id] = true);
  dispatch({ type: "OPEN_DIALOG", focusKey: key, dialog: { kind: "fork", seat: id, mode: "fork", children, evidence, followText: "" } });
}
function closeDialog() { render.focusNext = S.dialog?.returnFocus; dispatch({ type: "CLOSE_DIALOG" }); }
document.addEventListener("click", e => {
  const el = e.target.closest("[data-act]");
  if (S.popover && !e.target.closest("#pop") && !(el && el.dataset.act === "pop")) { dispatch({ type: "CLOSE_POPOVER" }); if (!el) return; }
  if (!el) return;
  const a = el.dataset.act, id = el.dataset.id;
  if (a === "scrim") { if (e.target === el) closeConv(); return; }
  if (a === "dscrim") { if (e.target === el) closeDialog(); return; }
  if (a === "select") {
    if (el.closest(".preview")) return;
    const now = performance.now();
    if (el.dataset.dbl === "group" && lastClick.id === id && now - lastClick.t < 600) { dispatch({ type: "TOGGLE_GROUP", gid: el.dataset.gid }); lastClick = { id: null, t: 0 }; return; }
    lastClick = { id, t: now };
    if (id.startsWith("grp:") || S.data.flows[S.flowId].nodes[id]) dispatch({ type: "SELECT", id });
    return;
  }
  ({
    "view": () => dispatch({ type: "SET_VIEW", view: el.dataset.view }),
    "tab": () => dispatch({ type: "SET_TAB", tab: el.dataset.tab }),
    "fit": () => doFit(),
    "zoom": () => { const c = document.getElementById("canvas"); zoomAt(+el.dataset.f, c.clientWidth / 2, c.clientHeight / 2); },
    "focus": () => { dispatch({ type: "FOCUS", id: S.focus[S.flowId] ? null : id }); if (document.getElementById("canvas")) requestAnimationFrame(() => doFit()); },
    "group": () => dispatch({ type: "TOGGLE_GROUP", gid: el.dataset.gid }),
    "pop": () => dispatch({ type: "POPOVER", name: el.dataset.name }),
    "close-pop": () => { render.focusNext = "inbox"; dispatch({ type: "CLOSE_POPOVER" }); },
    "conv": () => { const fk = el.closest("#pop") ? "inbox" : el.dataset.key; dispatch({ type: "OPEN_CONV", flowId: el.dataset.flow, nodeId: id, focusKey: fk }); },
    "open-origin": () => dispatch({ type: "OPEN_CONV", flowId: S.flowId, nodeId: "origin", focusKey: el.dataset.key }),
    "close-conv": closeConv,
    "goto": () => { dispatch({ type: "CLOSE_POPOVER" }); dispatch({ type: "SELECT", flowId: el.dataset.flow, id }); if (isNarrow()) dispatch({ type: "NARROW_OPEN", id, scroll: 0 }); },
    "send": sendDraft,
    "pick": () => dispatch({ type: "PICK", inboxId: el.dataset.inbox, v: el.dataset.v, multi: !!el.dataset.multi }),
    "reply": () => { const item = S.data.inbox.find(i => i.id === el.dataset.inbox), text = composeAnswer(item); if (!text) return; render.focusNext = S.conv ? null : "inbox"; S = { ...S, data: { ...S.data, lastReply: { inboxId: el.dataset.inbox, version: +el.dataset.version, text } } }; dispatch({ type: "REPLY", inboxId: el.dataset.inbox, version: +el.dataset.version, text }); },
    "replay": () => { const r = S.data.lastReply; if (r) dispatch({ type: "REPLY", ...r }); },
    "reset": () => dispatch({ type: "RESET" }),
    "tick": () => dispatch({ type: "TICK" }),
    "nfilter": () => dispatch({ type: "NARROW_FILTER", filter: el.dataset.f }),
    "nopen": () => dispatch({ type: "NARROW_OPEN", id, scroll: document.getElementById("ncards").scrollTop }),
    "nback": () => { render.restoreNarrow = true; render.focusNext = "nc-" + S.narrow.detail; dispatch({ type: "NARROW_BACK" }); },
    "create-flow": () => dispatch({ type: "CREATE_FLOW" }),
    "plan-remove": () => dispatch({ type: "PLAN_REMOVE", id }),
    "add-reviewer": () => dispatch({ type: "ADD_REVIEWER" }),
    "max": () => dispatch({ type: "SET_MAX", delta: +el.dataset.delta, flowId: S.flowId }),
    "save-preset": () => dispatch({ type: "SAVE_PRESET", name: S.drafts.preset }),
    "apply-preset": () => dispatch({ type: "APPLY_PRESET", index: +el.dataset.index }),
    "run": () => dispatch({ type: "RUN" }),
    "fork": () => openFork(id, el.dataset.key),
    "constraint": () => dispatch({ type: "OPEN_DIALOG", focusKey: el.dataset.key, dialog: { kind: "constraint", text: "" } }),
    "merge": () => { const fk = el.closest("#pop") ? "inbox" : el.dataset.key; if (S.flowId !== "fl-research") dispatch({ type: "SET_FLOW", id: "fl-research" }); dispatch({ type: "OPEN_MERGE", focusKey: fk }); },
    "dclose": closeDialog,
    "dset": () => dispatch({ type: "DIALOG_SET", patch: { [el.dataset.k]: el.dataset.v } }),
    "disp": () => dispatch({ type: "MERGE_DISP", id, d: el.dataset.d }),
    "merge-refresh": () => dispatch({ type: "MERGE_REFRESH" }),
    "merge-send": () => { render.focusNext = S.dialog.returnFocus; dispatch({ type: "MERGE_SEND" }); },
    "revise": () => { S.data.flows["fl-research"].nodes.B1.revised = true; dispatch({ type: "REVISE_SOURCE" }); },
    "fork-confirm": () => dispatch({ type: "FORK" }),
    "follow-confirm": () => { render.focusNext = S.dialog.returnFocus; dispatch({ type: "FOLLOW_UP" }); },
    "constraint-confirm": () => { render.focusNext = S.dialog.returnFocus; dispatch({ type: "ADD_CONSTRAINT" }); },
    "cite": () => dispatch({ type: "CITE", id }),
    "start-pipeline": () => dispatch({ type: "START_PIPELINE" }),
    "policy": () => dispatch({ type: "OPEN_DIALOG", focusKey: el.dataset.key, dialog: { kind: "policy" } }),
    "set-policy": () => dispatch({ type: "POLICY", session: el.dataset.session, policy: el.dataset.v }),
    "budget": () => dispatch({ type: "BUDGET", delta: +el.dataset.delta }),
    "pause": () => dispatch({ type: "PAUSE" }),
    "monitor": () => dispatch({ type: "MONITOR" }),
    "remote-cancel": () => dispatch({ type: "OPEN_DIALOG", focusKey: el.dataset.key, dialog: { kind: "remote-cancel" } }),
    "remote-cancel-confirm": () => { render.focusNext = S.dialog.returnFocus; dispatch({ type: "REMOTE_CANCEL" }); },
    "templates": () => dispatch({ type: "OPEN_DIALOG", focusKey: el.dataset.key || "flowsel", dialog: { kind: "templates" } }),
    "use-template": () => { const map = { research: "fl-research", pipeline: "fl-release", arena: "fl-arena", interrogate: "fl-interrogate" }; dispatch({ type: "CLOSE_DIALOG" }); dispatch({ type: "SET_FLOW", id: map[id] }); },
    "profiles": () => dispatch({ type: "OPEN_DIALOG", focusKey: el.dataset.key, dialog: { kind: "profiles", name: "builder" } }),
    "save-profile": () => { const p = S.data.profiles[S.dialog.name || "builder"], d = S.dialog.draft || {}; dispatch({ type: "SAVE_PROFILE", name: S.dialog.name || "builder", patch: { provider: d.provider || p.provider, model: d.model || p.model, access: d.access || p.access } }); dispatch({ type: "DIALOG_SET", patch: { draft: null } }); },
    "arena": () => dispatch({ type: "OPEN_DIALOG", focusKey: el.dataset.key, dialog: { kind: "arena", base: "C2", picks: ["stream"] } }),
    "ar-pick": () => { const p = S.dialog.picks || []; dispatch({ type: "DIALOG_SET", patch: { picks: p.includes(id) ? p.filter(x => x !== id) : [...p, id] } }); },
    "arena-integrate": () => { const base = S.dialog.base || "C2", imps = S.data.flows["fl-arena"].arena.improvements.filter(i => i.from !== base).map(i => i.id); dispatch({ type: "ARENA_INTEGRATE", base, picks: (S.dialog.picks || []).filter(p => imps.includes(p)) }); },
    "fix-task": () => dispatch({ type: "FIX_TASK", id }),
    "adv": () => dispatch({ type: "ADVANCE", minutes: +el.dataset.m }),
    "conn": () => dispatch({ type: "CONN" }),
    "telemetry": () => dispatch({ type: "TELEMETRY" }),
    "compete": () => dispatch({ type: "COMPETE" }),
    "failval": () => dispatch({ type: "FAIL_VALIDATION" }),
    "replay-event": () => dispatch({ type: "REPLAY_EVENT" }),
    "export": exportJSON,
    "import": () => document.getElementById("importfile").click(),
    "fpick": () => { const p = S.dialog.followPicks || [], v = el.dataset.v; dispatch({ type: "DIALOG_SET", patch: { followPicks: p.includes(v) ? p.filter(x => x !== v) : [...p, v] } }); },
    "ch-pick": () => dispatch({ type: "DIALOG_SET", patch: { ch: { ...(S.dialog.ch || {}), [id]: { ...((S.dialog.ch || {})[id] || {}), pick: el.dataset.v } } } }),
  }[a] || (() => {}))();
});
function closeConv() { render.focusNext = S.conv.returnTo.focusKey; dispatch({ type: "CLOSE_CONV" }); }
function sendDraft() {
  const { flowId, nodeId } = S.conv, t = (S.drafts[`${flowId}/${nodeId}`] || "").trim(); if (!t) return;
  const n = S.data.flows[flowId].nodes[nodeId], item = n.inbox && S.data.inbox.find(i => i.id === n.inbox && !i.resolved);
  if (item) { S = { ...S, data: { ...S.data, lastReply: { inboxId: item.id, version: item.version, text: t } } }; dispatch({ type: "REPLY", inboxId: item.id, version: item.version, text: t }); }
  else dispatch({ type: "SEND", flowId, nodeId, text: t });
}
document.addEventListener("input", e => {
  const t = e.target;
  if (t.dataset.draft) {
    S = reduce(S, { type: "DRAFT", key: t.dataset.draft, text: t.value });
    if (t.dataset.draft !== "preset") render();
  }
  if (t.dataset.plan && t.dataset.field === "objective") { S = reduce(S, { type: "PLAN_EDIT", id: t.dataset.plan, field: "objective", value: t.value }); render(); }
  if (t.dataset.chnote) { S = reduce(S, { type: "DIALOG_SET", patch: { ch: { ...(S.dialog.ch || {}), [t.dataset.chnote]: { ...((S.dialog.ch || {})[t.dataset.chnote] || {}), note: t.value } } } }); render(); }
  if (t.dataset.dfield) { S = reduce(S, { type: "DIALOG_SET", patch: { [t.dataset.dfield]: t.value } }); render(); }
});
document.addEventListener("change", e => {
  const t = e.target;
  if (t.id === "flowsel") { if (t.value === "__new") { t.value = S.flowId; dispatch({ type: "OPEN_DIALOG", focusKey: "flowsel", dialog: { kind: "templates" } }); } else dispatch({ type: "SET_FLOW", id: t.value }); }
  if (t.id === "importfile" && t.files[0]) importJSON(t.files[0]);
  if (t.dataset.pdraft) { const p = S.data.profiles[S.dialog.name || "builder"], d = { provider: p.provider, model: p.model, access: p.access, ...(S.dialog.draft || {}) }; d[t.dataset.pdraft] = t.value; if (t.dataset.pdraft === "provider") d.model = MODELS[t.value][0]; dispatch({ type: "DIALOG_SET", patch: { draft: d } }); }
  if (t.id === "scenario") dispatch({ type: "RESET", scenario: t.value });
  if (t.dataset.plan && t.dataset.field !== "objective") dispatch({ type: "PLAN_EDIT", id: t.dataset.plan, field: t.dataset.field, value: t.value });
  if (t.dataset.dchild) { const ch = clone(S.dialog.children), c = ch[+t.dataset.dchild]; c[t.dataset.field] = t.value; if (t.dataset.field === "provider") c.model = MODELS[t.value][0]; dispatch({ type: "DIALOG_SET", patch: { children: ch } }); }
  if (t.dataset.devidence) dispatch({ type: "DIALOG_SET", patch: { evidence: { ...S.dialog.evidence, [t.dataset.devidence]: t.checked } } });
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    if (S.dialog) return closeDialog();
    if (S.conv) return closeConv();
    if (S.popover) { render.focusNext = S.popover === "inbox" ? "inbox" : "cap"; return dispatch({ type: "CLOSE_POPOVER" }); }
    if (S.narrow.detail) { render.restoreNarrow = true; render.focusNext = "nc-" + S.narrow.detail; return dispatch({ type: "NARROW_BACK" }); }
  }
  if (S.conv && !S.dialog && e.key === "Enter" && (e.metaKey || e.ctrlKey)) { const b = document.querySelector('[data-key="conv-send"]'); if (b && !b.disabled) b.click(); return; }
  const trap = S.dialog ? ".dlg" : S.conv ? ".conv" : null;
  if (trap && e.key === "Tab") {
    const f = [...document.querySelectorAll(`${trap} button:not(:disabled), ${trap} textarea, ${trap} input, ${trap} select`)]; const i = f.indexOf(document.activeElement);
    if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
  }
  if (e.target.id === "canvas") {
    const m = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[e.key];
    if (m) { e.preventDefault(); pan(...m); }
    const c = e.target;
    if (e.key === "+" || e.key === "=") zoomAt(1.2, c.clientWidth / 2, c.clientHeight / 2);
    if (e.key === "-") zoomAt(1 / 1.2, c.clientWidth / 2, c.clientHeight / 2);
    if (e.key === "0") doFit();
  }
});
let wasNarrow = isNarrow();
window.addEventListener("resize", () => { if (isNarrow() !== wasNarrow) { wasNarrow = isNarrow(); render(); } });

/* ============================== PROTOTYPE C ==============================
   Pipeline simulation, waits and heartbeats, faults, persistence, Arena, Interrogate, profiles.
   All SIMULATED. Times are a fake clock. No real job, lock, model or billing is involved. */
STATUS.failed = { label: "Failed", glyph: "✕", tone: "bad" };
STATUS.cancelled = { label: "Cancelled", glyph: "⊘", tone: "muted" };
STATUS.unknown = { label: "Unknown", glyph: "?", tone: "bad" };

const PROFILE_DEFAULTS = {
  lead: { provider: "claude", model: "Opus 5.5", role: "synthesis", access: "reports" },
  builder: { provider: "claude", model: "Opus 5.5", role: "implementation", access: "isolatedWorktree" },
  challenger: { provider: "codex", model: "gpt-5.3", role: "review", access: "disposableTestCopy" },
  verifier: { provider: "claude", model: "Sonnet 5.5", role: "verification", access: "disposableTestCopy" },
  buyer: { provider: "codex", model: "gpt-5.3", role: "research", access: "webAndOwnReports" },
  analyst: { provider: "claude", model: "Opus 5.5", role: "research", access: "webAndOwnReports" },
};
const ACCESS = ["reports", "webAndOwnReports", "isolatedWorktree", "disposableTestCopy"];
const TEMPLATES = [
  { id: "research", name: "Research", strategy: "partition", detail: "Parallel branches with a shared brief, join, merge preview.", seats: ["buyer", "analyst", "buyer"], gate: "Merge preview" },
  { id: "pipeline", name: "Pipeline", strategy: "dependencyGraph", detail: "Build, test, review, authorized deploy under a lock, observe, validate, report.", seats: ["builder", "challenger", "lead"], gate: "Release authorization" },
  { id: "arena", name: "Arena", strategy: "competing", detail: "Identical inputs, weighted rubric, anonymized cross-review, you pick a base and improvements.", seats: ["builder", "builder", "challenger", "verifier"], gate: "Selection" },
  { id: "interrogate", name: "Interrogate", strategy: "adversarial", detail: "Reviewers with different failure hypotheses. Only reproduced issues count as confirmed.", seats: ["challenger", "verifier"], gate: "Verdict report" },
];
const FOLLOW_SUGGEST = ["Summarize what changed since your last report.", "Show the primary source for each claim.", "Stop and report what you have now."];
const CHALLENGE_SUGGEST = ["Show the primary source, or downgrade the claim to unverified.", "Find a second independent source.", "Explain why the conflicting finding is wrong."];
const HEARTBEAT_EVERY = 30;

function pipelineFlow() {
  const A = (title, extra) => ({ kind: "task", title, provider: "adapter", role: "adapter", status: "draft", lastChange: 14 * 60 + 20, activity: "Draft", next: "—", usage: null, ...extra });
  const M = (title, profile, extra) => ({ kind: "task", title, profile, role: profile, status: "draft", lastChange: 14 * 60 + 20, activity: "Draft", next: "—", attempt: 0, agentId: null, usage: { tin: 0, tout: 0, cache: 0, min: 0, usd: 0 }, ...extra });
  return {
    workspace: "ws-tesselo-ingest", title: "Pipeline · ingest v2.4 release", started: null, phase: "ready", planRev: 0, ctxRev: 1, max: 2, template: "pipeline",
    origin: { agentId: "ag_ops_12aa", name: "Ops chat", provider: "claude", model: "Opus 5.5", state: "idle" },
    nodes: {
      origin: { kind: "origin", title: "Ops chat · release v2.4", status: "done", lastChange: 14 * 60 + 18, provider: "claude", agentId: "ag_ops_12aa" },
      build: M("Build · ingest v2.4", "builder"),
      watch: A("Watch · current job nightly-backfill #4821"),
      test: A("Tests · local suite"),
      review: M("Review · challenger", "challenger"),
      release: A("Release gate · your authorization", { kind: "task", role: "gate", provider: null }),
      deploy: A("Deploy · eu-west under the lock"),
      run: A("Run · submit once"),
      observe: A("Observe · job status"),
      validate: A("Validate · data checks"),
      report: M("Report to Ops chat", "lead", { provider: "origin" }),
    },
    edges: [["origin", "build"], ["origin", "watch"], ["build", "test"], ["build", "review"], ["test", "release"], ["review", "release"], ["watch", "release"], ["release", "deploy"], ["deploy", "run"], ["run", "observe"], ["observe", "validate"], ["validate", "report"]],
    groups: { "g-pre": { label: "Build and checks", members: ["build", "test", "review"] }, "g-remote": { label: "Remote run under the lock", members: ["deploy", "run", "observe", "validate"] } },
    findings: {}, merges: [],
    sim: {
      t: 0, paused: false, monitoring: true, telemetry: "ok", failValidation: false, authorized: false, remoteCancel: null,
      jobA: { id: "nightly-backfill #4821", pct: 62 }, job: null, lock: { holder: "nightly-backfill #4821", by: "data-platform team", until: null, queue: null },
      lease: null, lastCheck: null, lastOk: null, lastProgress: null, checks: 0, failedChecks: 0, backoff: 2, nextCheckAt: null,
      modelMin: 0, waitMin: 0, events: [], seq: 0, applied: [],
      budget: { cap: 6, used: 0 },
      sessions: {
        lead: { label: "Lead · Ops chat", provider: "claude", ttl: 60, policy: "checkpoint", pings: 0, wakes: 0, nextPing: null },
        builder: { label: "Builder · idle after build", provider: "claude", ttl: 5, policy: "checkpoint", pings: 0, wakes: 0, nextPing: null },
        reviewer: { label: "Reviewer · idle after review", provider: "codex", ttl: null, policy: "checkpoint", pings: 0, wakes: 0, nextPing: null },
      },
    },
  };
}
function arenaFlow() {
  const D = (title, extra) => ({ kind: "task", status: "done", lastChange: 13 * 60 + 50, next: "—", ...extra, title });
  return {
    workspace: "ws-tesselo-ingest", title: "Arena · faster tile parser", started: 12 * 60 + 30, phase: "running", planRev: 1, ctxRev: 1, max: 2, template: "arena",
    origin: { agentId: "ag_ops_12aa", name: "Ops chat", provider: "claude", model: "Opus 5.5", state: "idle" },
    nodes: {
      origin: { kind: "origin", title: "Ops chat · parser is too slow", status: "done", lastChange: 12 * 60 + 28, provider: "claude", agentId: "ag_ops_12aa" },
      freeze: D("Freeze · commit 4e1c9a2, rubric v1", { provider: "adapter", role: "adapter", activity: "Same inputs and checks for both candidates" }),
      fork: { kind: "fork", title: "Fork · 2 isolated worktrees" },
      C1: D("Candidate 1 · isolated worktree", { provider: "claude", model: "Opus 5.5", profile: "builder", role: "builder", agentId: "ag_c1_a11", attempt: 1, activity: "48/48 tests · 182 ms · 41 MB", usage: U(410000, 26000, 1300000, 48) }),
      C2: D("Candidate 2 · isolated worktree", { provider: "codex", model: "gpt-5.3", profile: "builder", role: "builder", agentId: "ag_c2_b22", attempt: 1, activity: "48/48 tests · 141 ms · 63 MB", usage: U(380000, 24000, 900000, 44, 2.31) }),
      join: { kind: "join", title: "Join · both candidates" },
      judge: D("Cross-review · anonymized", { provider: "codex", model: "gpt-5.3", profile: "challenger", role: "challenger", agentId: "ag_j_c33", attempt: 1, activity: "Scored both against rubric v1", usage: U(120000, 9000, 200000, 14, 0.71) }),
      select: { kind: "task", title: "Selection · you pick base and improvements", status: "needs", role: "gate", lastChange: 13 * 60 + 52, activity: "Waiting for your selection", next: "Integrate" },
      integrate: { kind: "task", title: "Integrate · selected improvements", status: "pending", provider: "claude", model: "Opus 5.5", profile: "builder", role: "builder", lastChange: 13 * 60 + 52, activity: "Not started", next: "After selection", usage: U(0, 0, 0, 0) },
      verify: { kind: "task", title: "Verify · rerun the same checks", status: "pending", provider: "claude", model: "Sonnet 5.5", profile: "verifier", role: "verifier", lastChange: 13 * 60 + 52, activity: "Not started", next: "After integration", usage: U(0, 0, 0, 0) },
    },
    edges: [["origin", "freeze"], ["freeze", "fork"], ["fork", "C1"], ["fork", "C2"], ["C1", "join"], ["C2", "join"], ["join", "judge"], ["judge", "select"], ["select", "integrate"], ["integrate", "verify"]],
    groups: { "g-cands": { label: "Candidates", members: ["C1", "C2"] } }, findings: {}, merges: [],
    arena: {
      rubric: [{ id: "correct", label: "Correctness (mandatory)", w: 50, mandatory: true }, { id: "runtime", label: "Runtime", w: 25 }, { id: "memory", label: "Memory", w: 15 }, { id: "read", label: "Readability (judge)", w: 10 }],
      cands: { C1: { tests: "48/48", pass: true, runtime: 182, memory: 41, read: 4, note: "Streaming buffer keeps memory low. Clear error messages." },
               C2: { tests: "48/48", pass: true, runtime: 141, memory: 63, read: 3, note: "SIMD row decoder is fast. Loads the whole tile in memory." } },
      improvements: [{ id: "simd", from: "C2", label: "SIMD row decoder", runtime: -41, memory: 0 }, { id: "stream", from: "C1", label: "Streaming buffer", runtime: 3, memory: -22 }, { id: "errors", from: "C1", label: "Clear error messages", runtime: 0, memory: 0 }, { id: "nodep", from: "C2", label: "Drops the zlib wrapper dependency", runtime: -2, memory: -1 }],
      result: null,
    },
  };
}
function interrogateFlow() {
  const D = (title, extra) => ({ kind: "task", status: "done", lastChange: 13 * 60 + 30, next: "—", ...extra, title });
  return {
    workspace: "ws-tesselo-ingest", title: "Interrogate · ingest v2.4 diff", started: 12 * 60 + 50, phase: "running", planRev: 1, ctxRev: 1, max: 2, template: "interrogate",
    origin: { agentId: "ag_ops_12aa", name: "Ops chat", provider: "claude", model: "Opus 5.5", state: "idle" },
    nodes: {
      origin: { kind: "origin", title: "Ops chat · review v2.4", status: "done", lastChange: 12 * 60 + 48, provider: "claude", agentId: "ag_ops_12aa" },
      fork: { kind: "fork", title: "Fork · 2 hypotheses" },
      H1: D("Challenger · hypothesis: the lease expires mid-deploy", { provider: "codex", model: "gpt-5.3", profile: "challenger", role: "challenger", agentId: "ag_h1_d01", attempt: 1, activity: "Reported 2 issues", usage: U(150000, 11000, 300000, 19, 0.88) }),
      H2: D("Verifier · hypothesis: retries duplicate rows", { provider: "claude", model: "Sonnet 5.5", profile: "verifier", role: "verifier", agentId: "ag_h2_d02", attempt: 1, activity: "Reported 1 issue", usage: U(140000, 9000, 280000, 17) }),
      join: { kind: "join", title: "Join · both reports" },
      repro: D("Reproduce · clean copy of 4e1c9a2", { provider: "adapter", role: "adapter", activity: "3 attempts: 1 reproduced, 1 fixture missing, 1 not reproduced" }),
      verdict: { kind: "task", title: "Verdict report", status: "done", role: "gate", lastChange: 13 * 60 + 34, activity: "1 confirmed · 1 unverified · 1 dismissed", next: "Fixes need a new task" },
    },
    edges: [["origin", "fork"], ["fork", "H1"], ["fork", "H2"], ["H1", "join"], ["H2", "join"], ["join", "repro"], ["repro", "verdict"]],
    groups: {}, findings: {}, merges: [],
    issues: [
      { id: "I-1", by: "H1", verdict: "confirmed", claim: "Lease renewal is skipped when a deploy runs longer than 10 minutes.", repro: "npm test -- lease.spec.ts -t long-deploy", expected: "lease renewed at 09:00", actual: "lease expired at 10:00", commit: "4e1c9a2" },
      { id: "I-2", by: "H2", verdict: "unverified", claim: "A retry after a timeout writes duplicate rows.", repro: "npm run replay -- --fixture prod-sample-2026-11", expected: "0 duplicates", actual: "Fixture prod-sample-2026-11 is not available in the clean copy", commit: "4e1c9a2" },
      { id: "I-3", by: "H1", verdict: "dismissed", claim: "Heartbeat cleanup races with cancellation.", repro: "npm test -- heartbeat.spec.ts -t cancel-race (50 runs)", expected: "a leaked timer", actual: "0 leaked timers in 50 runs; cleanup is idempotent", commit: "4e1c9a2" },
    ],
  };
}

/* ---- pipeline step: one simulated minute ---- */
function plog(f, now, text, kind = "event") { f.sim.events.push({ t: now, text, kind, seq: ++f.sim.seq }); }
function holdModel(n, now) { n.holdsSlot = true; n.usage.tin += 3800; n.usage.tout += 240; n.usage.cache += 9600; n.usage.min += 1; if (BILLING[n.provider] === "api") n.usage.usd = +(n.usage.usd + 0.042).toFixed(3); n.lastChange = now; }
function startModel(f, id, now, d) {
  const n = f.nodes[id], prof = d.profiles[n.profile];
  n.status = "running"; n.attempt = 1; n.agentId = "ag_" + id + "_" + (now % 997).toString(16); n.pinned = `${n.profile}@v${prof.v}`;
  if (n.provider !== "origin") { n.provider = prof.provider; n.model = prof.model; }
  n.activity = "Started"; n.next = "Work, then report"; n.lastChange = now; n.prog = 0;
  plog(f, now, `${id} started · ${PROVIDERS[n.provider]} ${n.model || ""} · profile ${n.pinned}`);
}
function stepPipeline(f, d, now) {
  const s = f.sim, n = f.nodes; if (f.phase !== "running") return;
  s.t++;
  const can = !s.paused;
  const modelBusy = ["build", "review", "report"].some(k => n[k].status === "running");
  // build
  if (n.build.status === "queued" && can) startModel(f, "build", now, d);
  if (n.build.status === "running") { holdModel(n.build, now); n.build.prog++; n.build.activity = ["Reading the diff plan", "Writing the parser change", "Running unit tests locally", "Building the image"][Math.min(3, Math.floor(n.build.prog / 10))];
    if (n.build.prog >= 40) { Object.assign(n.build, { status: "done", holdsSlot: false, activity: "Commit 9b2f1c0 · image sha256:5c1e…a7", next: "—" }); plog(f, now, "build done · artifact sha256:5c1e…a7"); n.test.status = "queued"; n.review.status = "queued"; } }
  // test (adapter) and review (model)
  if (n.test.status === "queued" && can) { Object.assign(n.test, { status: "running", activity: "Running 318 tests", lastChange: now, prog: 0 }); }
  if (n.test.status === "running") { n.test.prog++; if (n.test.prog >= 10) { Object.assign(n.test, { status: "done", activity: "318 passed, 0 failed", lastChange: now }); plog(f, now, "tests passed (318)"); } }
  if (n.review.status === "queued" && can) startModel(f, "review", now, d);
  if (n.review.status === "running") { holdModel(n.review, now); n.review.prog++; n.review.activity = "Reviewing the diff and the test log"; if (n.review.prog >= 20) { Object.assign(n.review, { status: "done", holdsSlot: false, activity: "Approved · 1 nit deferred" }); plog(f, now, "review approved"); } }
  // external checks every 2 minutes (backoff when telemetry fails), with no model involved
  const watching = n.watch.status === "waiting" || n.deploy.status === "waiting" || n.observe.status === "waiting" || n.observe.status === "unknown";
  if (watching && s.monitoring && (s.nextCheckAt == null || now >= s.nextCheckAt)) {
    s.lastCheck = now; s.checks++;
    if (s.telemetry === "lost") { s.failedChecks++; s.backoff = Math.min(8, s.backoff * 2); plog(f, now, `status check failed (no response) · retry in ${s.backoff} min`, "warn"); }
    else {
      s.lastOk = now; s.backoff = 2;
      if (n.watch.status === "waiting") { s.jobA.pct = Math.min(100, s.jobA.pct + 1); s.lastProgress = { t: now, text: `#4821 at ${s.jobA.pct}%` };
        n.watch.activity = `nightly-backfill #4821 at ${s.jobA.pct}%`; n.watch.lastChange = now;
        if (s.jobA.pct >= 100) { Object.assign(n.watch, { status: "done", activity: "#4821 finished OK · lock released" }); if (s.lock.holder === "nightly-backfill #4821") s.lock = { holder: null }; plog(f, now, "nightly-backfill #4821 finished · eu-west lease free"); } }
      if (s.lock.until && now >= s.lock.until) { plog(f, now, `${s.lock.holder} released the eu-west lease`); s.lock = { holder: null }; }
      if (n.observe.status === "waiting" || n.observe.status === "unknown") {
        if (s.remoteCancel === "requested") { s.remoteCancel = "confirmed"; Object.assign(n.observe, { status: "cancelled", activity: `Remote job ${s.job.id} cancelled · confirmed by the scheduler at ${fmtT(now)}` }); ["validate", "report"].forEach(k => Object.assign(n[k], { status: "cancelled", activity: "Not run: remote job cancelled" })); plog(f, now, `scheduler confirmed cancellation of ${s.job.id}`, "warn"); }
        else { n.observe.status = "waiting"; s.job.pct = Math.min(100, +(s.job.pct + 100 / 70).toFixed(1)); s.lastProgress = { t: now, text: `${s.job.id} at ${Math.floor(s.job.pct)}% · ${Math.floor(s.job.pct * 4.2)}M rows` };
          n.observe.activity = `${s.job.id} at ${Math.floor(s.job.pct)}%`; n.observe.lastChange = now;
          if (s.job.pct >= 100) { completeJob(f, now); } }
      }
    }
    s.nextCheckAt = now + s.backoff;
  }
  if (s.telemetry === "lost" && n.observe.status === "waiting" && s.lastOk != null && now - s.lastOk >= 4) { n.observe.status = "unknown"; n.observe.activity = `Telemetry stale since ${fmtT(s.lastOk)} · unknown is not success`; }
  // release gate needs tests, review, watch and your authorization
  if (n.release.status === "pending" && ["test", "review", "watch"].every(k => n[k].status === "done")) {
    n.release.status = "needs"; n.release.activity = "Waiting for your authorization"; n.release.lastChange = now;
    d.inbox.push({ id: "in-release", type: "Release authorization", flow: "fl-release", node: "release", attempt: 1, version: 1, asked: now, unblocks: "deploy, run, observe, validate, report",
      question: "Authorize ingest v2.4 for eu-west production?", context: "Artifact ghcr.io/tesselo/ingest@sha256:5c1e…a7 · commit 9b2f1c0 · 318 tests passed · review approved. Deploy runs only while Flows holds the eu-west lease.",
      multi: false, options: [{ label: "Authorize this artifact for eu-west", detail: "Pinned to sha256:5c1e…a7. Any other digest needs a new authorization." }, { label: "Hold the release", detail: "Nothing deploys. Monitoring continues." }] });
    n.release.inbox = "in-release"; plog(f, now, "release gate waiting for your authorization");
  }
  // deploy under the lock, then submit once under the same lease
  if (n.deploy.status === "pending" && n.release.status === "done") n.deploy.status = "waiting";
  if (n.deploy.status === "waiting") {
    if (s.lock.holder && s.lock.holder !== "flows") { n.deploy.activity = `Lock held by ${s.lock.holder}`; n.deploy.wait = { condition: "eu-west ingest lease is free", holder: s.lock.holder, queue: s.lock.queue, lastCheck: s.lastCheck ?? now, nextCheck: s.nextCheckAt ?? now + 2, every: "2 min", policy: "Checkpoint (model slot released)", since: n.deploy.since ??= now }; }
    else if (can) { s.lock = { holder: "flows" }; s.lease = { acquired: now, renewed: now }; Object.assign(n.deploy, { status: "running", activity: "Lease acquired · state rechecked · deploying sha256:5c1e…a7", lastChange: now, prog: 0, wait: null }); plog(f, now, "acquired eu-west lease · rechecked state · deploying pinned digest"); }
  }
  if (n.deploy.status === "running") { n.deploy.prog++; if (n.deploy.prog >= 6) {
    Object.assign(n.deploy, { status: "done", activity: `Deployed sha256:5c1e…a7 to eu-west at ${fmtT(now)}`, lastChange: now });
    s.job = { id: "ingest-run #4822", pct: 0 }; Object.assign(n.run, { status: "done", activity: `Submitted once as ${s.job.id} · same lease, no gap`, lastChange: now });
    Object.assign(n.observe, { status: "waiting", activity: `${s.job.id} queued at the scheduler`, lastChange: now, since: now });
    s.lease.transferred = now; plog(f, now, `deployed · submitted ${s.job.id} under the same lease · lease ownership moved to the job`); } }
  // validate, then report
  if (n.validate.status === "queued") { Object.assign(n.validate, { status: "running", prog: 0, activity: "Checking schema, keys, freshness, row counts", lastChange: now }); }
  if (n.validate.status === "running") { n.validate.prog++; if (n.validate.prog >= 4) {
    if (s.failValidation) { Object.assign(n.validate, { status: "failed", activity: "Row count −18% vs yesterday (tolerance ±5%) · outputs quarantined", lastChange: now }); plog(f, now, "validation failed · outputs quarantined · release actions blocked", "warn");
      d.inbox.push({ id: "in-validate", type: "Failed check", flow: "fl-release", node: "validate", attempt: 1, version: 1, asked: now, unblocks: "the report",
        question: "Validation failed: row count −18% (tolerance ±5%). What next?", context: "Outputs are quarantined. Production tables still hold yesterday's data. Schema, key uniqueness and freshness passed.",
        multi: false, options: [{ label: "Keep quarantined and investigate", detail: "Starts a read-only investigation task" }, { label: "Prepare a rollback to v2.3", detail: "Drafts a plan. Nothing runs without your approval." }] });
      n.validate.inbox = "in-validate"; }
    else { Object.assign(n.validate, { status: "done", activity: "Schema OK · keys unique · fresh · rows +2.1% (±5%)", lastChange: now }); n.report.status = "queued"; plog(f, now, "validation passed"); } } }
  if (n.report.status === "queued" && can) { n.report.status = "running"; n.report.prog = 0; n.report.agentId = f.origin.agentId; n.report.pinned = `lead@v${d.profiles.lead.v}`; s.sessions.lead.wakes++; plog(f, now, "woke Lead with changes since its checkpoint"); }
  if (n.report.status === "running") { holdModel(n.report, now); n.report.prog++; n.report.activity = "Writing the release report"; if (n.report.prog >= 5) {
    Object.assign(n.report, { status: "done", holdsSlot: false, activity: "Report sent to Ops chat" });
    (d.transcripts["fl-release/origin"] ||= []).push({ who: "agent", t: now, text: `ingest v2.4 is live in eu-west. ${s.job.id} finished and passed validation (rows +2.1%). Elapsed ${Math.floor(s.t / 60)} h ${s.t % 60} min, ${s.modelMin} model-min, ${s.checks} external checks, ${Object.values(s.sessions).reduce((a, x) => a + x.pings, 0)} heartbeat calls.` });
    plog(f, now, "report delivered to Ops chat"); f.phase = "finished"; } }
  // heartbeats: only for warm, idle sessions, with budget
  for (const [k, ss] of Object.entries(s.sessions)) {
    const idle = k === "lead" ? n.report.status !== "running" && n.report.status !== "done" : k === "builder" ? n.build.status === "done" : n.review.status === "done";
    if (ss.policy !== "warm" || !idle || f.phase !== "running") { ss.nextPing = null; continue; }
    ss.nextPing ??= now + HEARTBEAT_EVERY;
    if (now >= ss.nextPing) {
      if (s.budget.used >= s.budget.cap) { if (!ss.exhausted) plog(f, now, `${ss.label}: heartbeat budget used up · monitoring continues externally`, "warn"); ss.exhausted = true; ss.nextPing = null; continue; }
      s.budget.used++; ss.pings++; ss.nextPing = now + HEARTBEAT_EVERY; plog(f, now, `${ss.label}: status-only heartbeat (wait live, agent idle, no permission pending, budget ${s.budget.used}/${s.budget.cap})`);
    }
  }
  if (["build", "review", "report"].some(k => n[k].status === "running")) s.modelMin++;
  if (watching) s.waitMin++; // counted separately: a model may work while an external wait runs
}
function completeJob(f, now) {
  const s = f.sim, n = f.nodes;
  s.job.pct = 100; s.applied.push("job.completed:" + s.job.id);
  Object.assign(n.observe, { status: "done", activity: `${s.job.id} completed at ${fmtT(now)}` });
  n.validate.status = "queued"; s.completionSeq = s.seq + 1; plog(f, now, `event job.completed ${s.job.id} (seq ${s.seq + 1}) applied`);
}
function advance(d, minutes) {
  const f = d.flows["fl-release"];
  for (let i = 0; i < minutes; i++) { d.clock++; if (f) stepPipeline(f, d, d.clock); if (d.clock % 10 === 0) { d.clock -= 10; tick(d); d.clock -= 0; } }
}

/* ---- state ---- */
function initialState(scenario = "pipeline") {
  if (scenario !== "pipeline") { const s = initialStateB(scenario); s.data.flows = { ...s.data.flows, "fl-release": pipelineFlow(), "fl-arena": arenaFlow(), "fl-interrogate": interrogateFlow() }; s.data.profiles = profiles0(); return s; }
  const s = initialStateB("fresh");
  s.scenario = "pipeline";
  s.data.flows = { "fl-release": pipelineFlow(), ...s.data.flows, "fl-arena": arenaFlow(), "fl-interrogate": interrogateFlow() };
  s.data.profiles = profiles0();
  s.flowId = "fl-release";
  return s;
}
function profiles0() { const p = {}; for (const [k, v] of Object.entries(PROFILE_DEFAULTS)) p[k] = { ...v, v: 1, history: [{ v: 1, ...v }] }; return p; }
function reduce(s, ev) {
  const P = () => s.data.flows["fl-release"];
  switch (ev.type) {
    case "TICK": return reduce(s, { type: "ADVANCE", minutes: 10 });
    case "ADVANCE": return withData(s, d => { advance(d, ev.minutes); return { toast: `Simulated clock +${ev.minutes >= 60 ? ev.minutes / 60 + " h" : ev.minutes + " min"} → ${fmtT(d.clock)}` }; });
    case "START_PIPELINE": return withData(s, d => { const f = d.flows["fl-release"]; f.phase = "running"; f.planRev = 1; f.started = d.clock;
      Object.values(f.nodes).forEach(n => { if (n.status === "draft") n.status = "pending"; });
      f.nodes.build.status = "queued"; Object.assign(f.nodes.watch, { status: "waiting", activity: "nightly-backfill #4821 at 62%", since: d.clock, wait: null });
      f.sim.nextCheckAt = d.clock; stepPipeline(f, d, d.clock);
      (d.transcripts["fl-release/origin"] ||= []).push({ who: "sys", t: d.clock, text: "Flow “Pipeline · ingest v2.4 release” started from template pipeline. Monitoring of #4821 starts now, in parallel with the build." });
      return { toast: "Pipeline started. Build runs while Flows watches #4821, which holds the lock.", selected: { ...s.selected, "fl-release": "watch" } }; });
    case "POLICY": return withData(s, d => { const ss = d.flows["fl-release"].sim.sessions[ev.session]; ss.policy = ev.policy; ss.nextPing = null; ss.exhausted = false; });
    case "BUDGET": return withData(s, d => { const b = d.flows["fl-release"].sim.budget; b.cap = Math.max(0, Math.min(20, b.cap + ev.delta)); Object.values(d.flows["fl-release"].sim.sessions).forEach(x => x.exhausted = false); });
    case "PAUSE": return withData(s, d => { const f = d.flows["fl-release"]; f.sim.paused = !f.sim.paused; plog(f, d.clock, f.sim.paused ? "paused · no new launches · monitoring continues" : "resumed"); return { toast: f.sim.paused ? "Paused. No new launches. Monitoring continues." : "Resumed." }; });
    case "MONITOR": return withData(s, d => { const f = d.flows["fl-release"]; f.sim.monitoring = !f.sim.monitoring; f.sim.nextCheckAt = d.clock; plog(f, d.clock, f.sim.monitoring ? "monitoring resumed" : "monitoring cancelled locally · remote jobs keep running", "warn"); return { toast: f.sim.monitoring ? "Monitoring resumed" : "Monitoring cancelled here. Remote jobs keep running." }; });
    case "REMOTE_CANCEL": return withData(s, d => { const f = d.flows["fl-release"]; f.sim.remoteCancel = "requested"; plog(f, d.clock, `remote cancellation requested for ${f.sim.job.id} · waiting for scheduler confirmation`, "warn"); return { dialog: null, toast: `Cancellation requested for ${f.sim.job.id}. Not confirmed yet.` }; });
    case "CONN": return s.disconnected ? { ...s, disconnected: null, toast: `Reconnected. ${s.data.flows["fl-release"].sim.seq - s.disconnected.seq} events since ${fmtT(s.disconnected.at)} reconciled. 0 duplicate launches.` }
                                       : { ...s, disconnected: { at: s.data.clock, seq: s.data.flows["fl-release"].sim.seq, flow: clone(s.data.flows["fl-release"]) }, toast: "Disconnected from the daemon (simulated)" };
    case "TELEMETRY": return withData(s, d => { const f = d.flows["fl-release"]; f.sim.telemetry = f.sim.telemetry === "ok" ? "lost" : "ok"; f.sim.nextCheckAt = d.clock; if (f.sim.telemetry === "ok") f.sim.backoff = 2; plog(f, d.clock, f.sim.telemetry === "lost" ? "telemetry lost (simulated)" : "telemetry restored", "warn"); });
    case "COMPETE": return withData(s, d => { const f = d.flows["fl-release"]; f.sim.lock = { holder: "hotfix-backfill #4830", by: "data-platform team", until: d.clock + 20, queue: "1 (reported by the lock service)" }; plog(f, d.clock, "hotfix-backfill #4830 took the eu-west lease · deploy waits", "warn"); return { toast: "Another job took the eu-west lock. Flows waits and never bypasses it." }; });
    case "FAIL_VALIDATION": return withData(s, d => { const f = d.flows["fl-release"]; f.sim.failValidation = !f.sim.failValidation; return { toast: f.sim.failValidation ? "Validation will fail (row count −18%)" : "Validation will pass" }; });
    case "REPLAY_EVENT": return withData(s, d => { const f = d.flows["fl-release"]; plog(f, d.clock, `duplicate event job.completed ${f.sim.job.id} (seq ${f.sim.completionSeq}) ignored · already applied`, "warn"); return { toast: "Duplicate completion event ignored. Nothing ran twice." }; });
    case "REPLY": {
      const item = s.data.inbox.find(i => i.id === ev.inboxId);
      const out = reduceB(s, ev);
      if (!item || item.flow !== "fl-release" || item.resolved) return out;
      return withData(out, d => { const f = d.flows["fl-release"], n = f.nodes[item.node];
        if (item.node === "release") {
          if (/^Authorize/.test(ev.text)) { f.sim.authorized = true; Object.assign(n, { status: "done", activity: "You authorized sha256:5c1e…a7 for eu-west", lastChange: d.clock }); plog(f, d.clock, "release authorized for eu-west · sha256:5c1e…a7"); }
          else { Object.assign(n, { status: "needs", activity: "Held by you · ask again from the gate", lastChange: d.clock }); plog(f, d.clock, "release held by you"); }
        } else { n.activity += ` · your decision: ${ev.text}`; plog(f, d.clock, `validation follow-up: ${ev.text}`); }
        n.inbox = null; });
    }
    case "SAVE_PROFILE": return withData(s, d => { const p = d.profiles[ev.name]; p.v += 1; Object.assign(p, ev.patch); p.history.push({ v: p.v, ...ev.patch }); return { toast: `${ev.name} saved as v${p.v}. Running seats keep their pinned version.`, dialog: { ...s.dialog, saved: ev.name } }; });
    case "ARENA_INTEGRATE": return withData(s, d => { const f = d.flows["fl-arena"], a = f.arena, base = a.cands[ev.base], picks = a.improvements.filter(i => ev.picks.includes(i.id));
      const runtime = base.runtime + picks.reduce((x, i) => x + i.runtime, 0), memory = base.memory + picks.reduce((x, i) => x + i.memory, 0);
      a.result = { base: ev.base, picks: ev.picks, runtime, memory, tests: "48/48" };
      Object.assign(f.nodes.select, { status: "done", activity: `Base ${ev.base} + ${picks.map(i => i.label).join(", ") || "no improvements"}` });
      Object.assign(f.nodes.integrate, { status: "done", activity: `Integrated ${picks.length} improvement(s) on ${ev.base}`, agentId: "ag_int_e44", attempt: 1, usage: U(90000, 7000, 210000, 12) });
      Object.assign(f.nodes.verify, { status: "done", activity: `Same checks rerun: 48/48 · ${runtime} ms · ${memory} MB`, agentId: "ag_ver_f55", attempt: 1, usage: U(60000, 3000, 120000, 6) });
      return { dialog: null, toast: `Integrated. Rerun: 48/48 tests, ${runtime} ms, ${memory} MB.`, selected: { ...s.selected, "fl-arena": "verify" } }; });
    case "FIX_TASK": return withData(s, d => { const f = d.flows["fl-interrogate"]; f.issues.find(i => i.id === ev.id).fix = "draft"; return { toast: `Fix task for ${ev.id} drafted. It needs your approval before it runs.` }; });
    case "IMPORT": return { ...ev.state, toast: "Imported state from JSON", dialog: null, conv: null, popover: null };
    default: return reduceB(s, ev);
  }
}

/* ---- persistence ---- */
const SAVE_KEY = "paseo-flows-prototype-C";
function persist() { try { const { toast, popover, dialog, conv, ...keep } = S; localStorage.setItem(SAVE_KEY, JSON.stringify({ savedAt: S.data.clock, state: keep })); } catch (e) { /* file:// storage can be blocked; export/import covers it */ } }
function loadSaved() { try { const raw = localStorage.getItem(SAVE_KEY); if (!raw) return null; const o = JSON.parse(raw); return { ...o.state, toast: `Restored your saved state (simulated clock ${fmtT(o.savedAt)}). Reset demo starts over.`, popover: null, dialog: null, conv: null }; } catch (e) { return null; } }
function exportJSON() { const blob = new Blob([JSON.stringify({ format: "paseo-flows-prototype", version: 1, state: S }, null, 1)], { type: "application/json" }); const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `paseo-flows-${fmtT(S.data.clock).replace(":", "")}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
function importJSON(file) { file.text().then(t => { try { const o = JSON.parse(t); if (o.format !== "paseo-flows-prototype" || !o.state?.data) throw new Error("Not a Paseo Flows prototype export"); dispatch({ type: "IMPORT", state: o.state }); } catch (e) { S = { ...S, toast: "Import failed: " + e.message }; render(); } }); }

/* ---- views ---- */
const viewFlow = () => S.disconnected && S.flowId === "fl-release" ? S.disconnected.flow : S.data.flows[S.flowId];
const dur = m => m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
function ttlText(ss) { return ss.ttl == null ? "unknown" : ss.ttl + " min"; }
function warmBlock(ss) { if (ss.ttl != null && ss.ttl < HEARTBEAT_EVERY) return `A ${ss.ttl}-minute cache cannot stay warm with a ${HEARTBEAT_EVERY}-minute heartbeat.`; return ""; }
function pipelineStrip(f) {
  if (f.template !== "pipeline" || f.phase === "ready") return "";
  const s = f.sim, pings = Object.values(s.sessions).reduce((a, x) => a + x.pings, 0), wakes = Object.values(s.sessions).reduce((a, x) => a + x.wakes, 0);
  return `<div class="headbtns">
    <span class="cost">Elapsed <b>${dur(s.t)}</b> · active model <b>${dur(s.modelMin)}</b> · external waiting <b>${dur(s.waitMin)}</b> · checks <b>${s.checks}</b>${s.failedChecks ? ` (${s.failedChecks} failed)` : ""} · model calls while waiting <b>${pings}</b> heartbeat, <b>${wakes}</b> wake</span>
    <button class="tb" data-act="policy" data-key="h-policy">Wait policy…</button>
    <button class="tb" data-act="pause" data-key="h-pause" aria-pressed="${s.paused}" ${f.phase === "running" ? "" : 'disabled'}>${s.paused ? "Resume launches" : "Pause launches"}</button>
    <button class="tb" data-act="monitor" data-key="h-monitor" aria-pressed="${!s.monitoring}" ${f.phase === "running" ? "" : 'disabled'}>${s.monitoring ? "Cancel monitoring" : "Resume monitoring"}</button>
    <button class="tb" data-act="remote-cancel" data-key="h-rcancel" ${s.job && ["waiting", "unknown"].includes(f.nodes.observe.status) && !s.remoteCancel ? "" : "disabled"}>Request remote cancellation…</button>
    ${s.job && ["waiting", "unknown"].includes(f.nodes.observe.status) ? "" : `<span class="note">Remote cancellation needs a submitted job.</span>`}
    ${s.paused ? `<span class="badge tone-warn">Paused · monitoring continues</span>` : ""}${!s.monitoring ? `<span class="badge tone-bad">Monitoring off · remote jobs still run</span>` : ""}${s.remoteCancel === "requested" ? `<span class="badge tone-warn">Remote cancel requested · not confirmed</span>` : ""}
  </div>`;
}
function readyView(f) {
  const t = TEMPLATES.find(x => x.id === "pipeline"), d = S.data;
  return `<div class="plan"><div class="card proposal" style="max-width:760px"><h3>Pipeline template · ready to start <span class="note">from Ops chat · 14:18</span></h3>
    <div>${esc(t.detail)}</div>
    <dl class="kv"><dt>Goal</dt><dd>Ship ingest v2.4 to eu-west without fighting the backfill for the lock.</dd>
      <dt>Seats</dt><dd>${["builder", "challenger", "lead"].map(p => `${p}@v${d.profiles[p].v} (${PROVIDERS[d.profiles[p].provider]} ${d.profiles[p].model})`).join(" · ")}</dd>
      <dt>External</dt><dd>Watch #4821 · tests · lockedDeploy · submitOnce · jobStatus · dataChecks</dd>
      <dt>Human gate</dt><dd>Release authorization tied to eu-west and the artifact digest</dd>
      <dt>Waiting</dt><dd>External checks every 2 min. No model slot while waiting. Default session policy: Checkpoint.</dd>
      <dt>Never</dt><dd>Bypass the lock · deploy an unauthorized digest · treat an unknown status as success</dd></dl>
    <div class="actions"><button class="btn primary" data-act="start-pipeline" data-key="start-pipeline">Start pipeline</button><button class="btn" data-act="templates" data-key="ready-templates">Other templates…</button><button class="btn" data-act="profiles" data-key="ready-profiles">Profiles…</button></div>
    <span class="note">Starting pins the current profile versions. Editing a profile later does not change this run.</span></div></div>`;
}
function cInspectorExtra(f, id) {
  const n = f.nodes[id]; if (!n) return "";
  let h = "";
  if (n.pinned) { const [p, v] = n.pinned.split("@v"), cur = S.data.profiles[p]; h += `<div class="sect">Profile</div><p class="note">${esc(n.pinned)} · pinned for this run${cur && cur.v > +v ? `. ${p}@v${cur.v} exists and applies to new runs only.` : "."}</p>`; }
  if (f.template === "pipeline" && f.sim && ["watch", "deploy", "observe"].includes(id) && ["waiting", "unknown", "done", "cancelled"].includes(n.status)) {
    const s = f.sim, isObs = id === "observe", job = isObs ? s.job : id === "watch" ? s.jobA : null;
    const lease = s.lock.holder === "flows" ? "held by Flows" : s.lease?.transferred ? `moved to ${s.job.id} at ${fmtT(s.lease.transferred)}` : s.lock.holder ? `held by ${s.lock.holder}` : "free";
    h += `<div class="sect">External wait</div><dl class="kv">
      <dt>Condition</dt><dd>${id === "watch" ? "#4821 finishes and frees the lease" : id === "deploy" ? "eu-west lease is free" : `${s.job?.id || "the run"} completes`}</dd>
      <dt>Remote handle</dt><dd class="mono">${esc(job?.id || "—")}</dd>
      <dt>Lease</dt><dd>${esc(lease)}</dd>
      ${id === "deploy" && s.lock.queue ? `<dt>Queue position</dt><dd>${esc(s.lock.queue)}</dd>` : id === "deploy" ? `<dt>Queue position</dt><dd>Not reported</dd>` : ""}
      <dt>Last progress</dt><dd>${s.lastProgress ? `${esc(s.lastProgress.text)} · ${fmtT(s.lastProgress.t)}` : "—"}</dd>
      <dt>Last good check</dt><dd>${s.lastOk != null ? fmtT(s.lastOk) : "—"}${s.telemetry === "lost" ? " · telemetry lost, unknown is not success" : ""}</dd>
      <dt>Next check</dt><dd>${!s.monitoring ? "Monitoring cancelled" : s.nextCheckAt != null && ["waiting", "unknown"].includes(n.status) ? `${fmtT(s.nextCheckAt)} (every ${s.backoff} min${s.backoff > 2 ? ", backing off" : ""})` : "—"}</dd>
      <dt>Elapsed</dt><dd>${n.since != null ? dur(CLOCK - n.since) : "—"} · model active 0 min</dd>
      <dt>Session policy</dt><dd>Lead: ${s.sessions.lead.policy === "warm" ? "Keep warm" : s.sessions.lead.policy === "sleep" ? "Sleep" : "Checkpoint"}</dd>
      <dt>Next wake</dt><dd>${isObs ? "Lead wakes when the job completes or a check fails" : id === "watch" ? "No model wakes. The release gate opens when all checks pass." : "No model wakes. Deploy starts when the lease is free."}</dd></dl>
      ${s.telemetry === "lost" && isObs ? `<p class="note">Stale telemetry: checks fail, so the job state is unknown. A stalled job would answer checks with unchanged progress.</p>` : ""}`;
  }
  if (id === "release" && f.template === "pipeline") h += `<div class="sect">Release preview</div><dl class="kv"><dt>Environment</dt><dd>eu-west production</dd><dt>Artifact</dt><dd class="mono">ghcr.io/tesselo/ingest@sha256:5c1e…a7</dd><dt>Commit</dt><dd class="mono">9b2f1c0</dd><dt>Evidence</dt><dd>318 tests passed · review approved · #4821 finished</dd><dt>Lock</dt><dd>Deploy and submit run inside one eu-west lease</dd></dl>`;
  if (id === "select" && f.arena) h += `<div class="actions"><button class="btn primary" data-act="arena" data-key="ins-arena" ${f.arena.result ? "disabled" : ""}>Compare and select…</button></div>${f.arena.result ? `<p class="note">Selected base ${f.arena.result.base}. See Verify for the rerun.</p>` : ""}`;
  if (id === "verdict" && f.issues) h += interrogateReport(f);
  return h;
}
function interrogateReport(f) {
  const g = v => f.issues.filter(i => i.verdict === v);
  const card = i => `<div class="finding"><div class="meta"><span class="mono">${i.id}</span>${badge(i.verdict === "confirmed" ? "Confirmed · reproduced" : i.verdict === "unverified" ? "Unverified · cannot block" : "Dismissed", i.verdict === "confirmed" ? "bad" : i.verdict === "unverified" ? "warn" : "muted")}${badge("by " + i.by)}</div>
    <div class="claim">${esc(i.claim)}</div>
    <div class="meta">Commit <span class="mono">${i.commit}</span> · <span class="mono">${esc(i.repro)}</span></div>
    <div class="meta">Expected: ${esc(i.expected)} · Actual: ${esc(i.actual)}</div>
    ${i.verdict === "unverified" ? `<p class="note">The reviewer could not reproduce this on a clean copy, because the fixture is unavailable. An unreproduced issue stays open as unverified. It cannot block as a confirmed defect.</p>` : ""}
    ${i.verdict === "confirmed" ? (i.fix ? `<span class="note">Fix task drafted · needs your approval</span>` : `<div class="actions"><button class="btn" data-act="fix-task" data-id="${i.id}" data-key="fix-${i.id}">Draft a fix task…</button></div>`) : ""}</div>`;
  return `<div class="sect">Confirmed (${g("confirmed").length})</div>${g("confirmed").map(card).join("")}
    <div class="sect">Unverified (${g("unverified").length})</div>${g("unverified").map(card).join("")}
    <div class="sect">Dismissed (${g("dismissed").length})</div>${g("dismissed").map(card).join("")}
    <p class="note">Fixes are separate tasks. This report changes no code.</p>`;
}
function renderInspector(flow) {
  let h = renderInspectorB(flow);
  const id = S.selected[S.flowId], extra = id && cInspectorExtra(flow, id);
  if (extra && S.tab === "overview") h = h.replace('<div class="insp-b">', `<div class="insp-b">${extra}`);
  return h;
}
function renderDialog() {
  const dl = S.dialog; if (!dl) return "";
  if (dl.kind === "policy") {
    const f = S.data.flows["fl-release"], s = f.sim;
    return `<div class="scrim" data-act="dscrim"><div class="dlg" role="dialog" aria-modal="true" aria-label="Wait policy">
      <div class="dlg-h"><b>While the pipeline waits · per session</b><span class="note">External checks run every 2 min with no model. These settings only decide what idle model sessions do.</span></div>
      <div class="dlg-b one">${Object.entries(s.sessions).map(([k, ss]) => { const blocked = warmBlock(ss); return `<div class="seat"><div class="hd"><b>${esc(ss.label)}</b><span class="note">${PROVIDERS[ss.provider]} · cache lifetime ${ttlText(ss)}</span></div>
        <div class="seg" role="radiogroup" aria-label="Policy for ${esc(ss.label)}">${[["sleep", "Sleep"], ["checkpoint", "Checkpoint"], ["warm", "Keep warm"]].map(([v, l]) => `<button role="radio" aria-checked="${ss.policy === v}" aria-pressed="${ss.policy === v}" data-act="set-policy" data-session="${k}" data-v="${v}" data-key="pol-${k}-${v}" ${v === "warm" && blocked ? "disabled" : ""}>${l}</button>`).join("")}</div>
        <span class="note">${ss.policy === "sleep" ? "Sleep: the session ends. A wake starts a new session from the brief and the last report." : ss.policy === "checkpoint" ? "Checkpoint: the session saves where it is and frees its slot. A wake sends only the changes since the checkpoint." : `Keep warm: a status-only ping every ${HEARTBEAT_EVERY} min while idle. Each ping is a model call.`}</span>
        ${blocked ? `<span class="note">Keep warm is off: ${esc(blocked)}</span>` : ""}
        ${ss.policy === "warm" && ss.ttl == null ? `<span class="note">Cache lifetime unknown: any saving from keeping it warm is unverified.</span>` : ""}
        <span class="note">So far: ${ss.pings} heartbeat call(s) · ${ss.wakes} wake turn(s)${ss.nextPing ? ` · next ping ${fmtT(ss.nextPing)}` : ""}${ss.exhausted ? " · budget used up, monitoring continues" : ""}</span></div>`; }).join("")}
        <div class="card"><h3>Heartbeat budget</h3><div class="stepper">Max heartbeat calls for this run <button data-act="budget" data-delta="-1" data-key="bud-minus" aria-label="Lower">−</button><b>${s.budget.cap}</b><button data-act="budget" data-delta="1" data-key="bud-plus" aria-label="Raise">+</button><span class="note">${s.budget.used} used. Separate from task launches.</span></div>
        <p class="note">Compare in this run: ${s.checks} external checks used no model. Heartbeats made ${Object.values(s.sessions).reduce((a, x) => a + x.pings, 0)} model calls. Billing effect is not shown: subscription charges cannot be inferred from API prices.</p></div></div>
      <div class="dlg-f"><span class="spacer"></span><button class="btn primary" data-act="dclose" data-key="d-cancel">Done</button></div></div></div>`;
  }
  if (dl.kind === "remote-cancel") {
    const s = S.data.flows["fl-release"].sim;
    return `<div class="scrim" data-act="dscrim"><div class="dlg" role="dialog" aria-modal="true" aria-label="Remote cancellation" style="width:560px">
      <div class="dlg-h"><b>Request remote cancellation of ${esc(s.job.id)}?</b></div>
      <div class="dlg-b one"><p>This asks the eu-west scheduler to stop the job. It is different from Cancel monitoring, which only stops Flows from checking.</p>
        <p class="note">The job counts as cancelled only after the scheduler confirms it, at the next status check. Validate and Report will not run.</p></div>
      <div class="dlg-f"><button class="btn" data-act="dclose" data-key="d-cancel">Keep the job running</button><span class="spacer"></span><button class="btn primary" data-act="remote-cancel-confirm" data-key="d-rcancel">Request cancellation</button></div></div></div>`;
  }
  if (dl.kind === "templates") {
    return `<div class="scrim" data-act="dscrim"><div class="dlg" role="dialog" aria-modal="true" aria-label="Templates">
      <div class="dlg-h"><b>New flow from a template</b><span class="note">Seats show the profile versions a new run would pin.</span></div>
      <div class="dlg-b"><div class="seats" style="grid-column:1/-1">${TEMPLATES.map(t => `<div class="seat"><div class="hd"><b>${esc(t.name)}</b>${badge(t.strategy)}</div><span class="note">${esc(t.detail)}</span>
        <span class="note">Seats: ${t.seats.map(p => `${p}@v${S.data.profiles[p].v}`).join(", ")} · Gate: ${esc(t.gate)}</span>
        <div class="actions"><button class="btn primary" data-act="use-template" data-id="${t.id}" data-key="tpl-${t.id}">${{ research: "Open research flow", pipeline: "Open pipeline", arena: "Open Arena example", interrogate: "Open Interrogate example" }[t.id]}</button></div></div>`).join("")}</div></div>
      <div class="dlg-f"><button class="btn" data-act="dclose" data-key="d-cancel">Close</button></div></div></div>`;
  }
  if (dl.kind === "profiles") {
    const name = dl.name || "builder", p = S.data.profiles[name], draft = dl.draft || { provider: p.provider, model: p.model, access: p.access };
    const pinned = Object.entries(S.data.flows).flatMap(([fid, f]) => Object.entries(f.nodes).filter(([, n]) => n.pinned?.startsWith(name + "@")).map(([nid, n]) => `${f.title.split(" · ")[0]} · ${nid} (${n.pinned})`));
    return `<div class="scrim" data-act="dscrim"><div class="dlg" role="dialog" aria-modal="true" aria-label="Profiles">
      <div class="dlg-h"><b>Profiles</b><span class="note">Saving makes a new version. Runs that already started keep the version they pinned.</span></div>
      <div class="dlg-b"><div><div class="chips">${Object.keys(S.data.profiles).map(k => `<button class="chip" aria-pressed="${k === name}" data-act="dset" data-k="name" data-v="${k}" data-key="prof-${k}">${k} · v${S.data.profiles[k].v}</button>`).join("")}</div>
        <div class="trio" style="margin-top:12px"><label>Provider <select data-pdraft="provider" data-key="pd-provider">${["claude", "codex"].map(o => `<option value="${o}"${o === draft.provider ? " selected" : ""}>${PROVIDERS[o]}</option>`).join("")}</select></label>
        <label>Model <select data-pdraft="model" data-key="pd-model">${MODELS[draft.provider].map(o => `<option${o === draft.model ? " selected" : ""}>${o}</option>`).join("")}</select></label>
        <label>Access <select data-pdraft="access" data-key="pd-access">${ACCESS.map(o => `<option${o === draft.access ? " selected" : ""}>${o}</option>`).join("")}</select></label></div>
        <p class="note">Access restricts a seat only where the adapter can enforce it.</p></div>
        <div><div class="sect">History</div>${p.history.map(h => `<div class="note">v${h.v} · ${PROVIDERS[h.provider]} ${h.model} · ${h.access}</div>`).join("")}
        <div class="sect">Pinned by running seats</div>${pinned.length ? pinned.map(x => `<div class="note">${esc(x)}</div>`).join("") : `<p class="note">No running seat uses ${name}.</p>`}</div></div>
      <div class="dlg-f"><button class="btn" data-act="dclose" data-key="d-cancel">Close</button><span class="spacer"></span>
        <button class="btn primary" data-act="save-profile" data-key="pd-save" ${draft.provider === p.provider && draft.model === p.model && draft.access === p.access ? 'disabled' : ""}>Save as ${name} v${p.v + 1}</button>
        ${draft.provider === p.provider && draft.model === p.model && draft.access === p.access ? `<span class="note">Change a field to save a new version.</span>` : ""}</div></div></div>`;
  }
  if (dl.kind === "arena") {
    const f = S.data.flows["fl-arena"], a = f.arena, base = dl.base || "C2", picks = dl.picks || ["stream"];
    const allFail = Object.values(a.cands).every(c => !c.pass);
    const best = { runtime: Math.min(...Object.values(a.cands).map(c => c.runtime)), memory: Math.min(...Object.values(a.cands).map(c => c.memory)) };
    const score = c => !c.pass ? 0 : Math.round(50 + 25 * best.runtime / c.runtime + 15 * best.memory / c.memory + 10 * c.read / 5);
    const imps = a.improvements.filter(i => i.from !== base);
    const pr = a.cands[base].runtime + imps.filter(i => picks.includes(i.id)).reduce((x, i) => x + i.runtime, 0), pm = a.cands[base].memory + imps.filter(i => picks.includes(i.id)).reduce((x, i) => x + i.memory, 0);
    return `<div class="scrim" data-act="dscrim"><div class="dlg" role="dialog" aria-modal="true" aria-label="Arena selection" style="width:1000px">
      <div class="dlg-h"><b>Arena · compare candidates</b><span class="note">Inputs frozen at 4e1c9a2 · rubric v1 frozen before launch · names hidden from the judge</span></div>
      <div class="dlg-b"><div>
        <table class="atable"><thead><tr><th>Criterion</th><th>Weight</th>${Object.keys(a.cands).map(k => `<th>Candidate ${k.slice(1)}</th>`).join("")}</tr></thead><tbody>
          <tr><td>Correctness (mandatory, measured)</td><td>50</td>${Object.values(a.cands).map(c => `<td>${c.tests} ${c.pass ? "✓" : "✕"}</td>`).join("")}</tr>
          <tr><td>Runtime (measured)</td><td>25</td>${Object.values(a.cands).map(c => `<td>${c.runtime} ms${c.runtime === best.runtime ? " · best" : ""}</td>`).join("")}</tr>
          <tr><td>Memory (measured)</td><td>15</td>${Object.values(a.cands).map(c => `<td>${c.memory} MB${c.memory === best.memory ? " · best" : ""}</td>`).join("")}</tr>
          <tr><td>Readability (judge, 1–5)</td><td>10</td>${Object.values(a.cands).map(c => `<td>${c.read}/5</td>`).join("")}</tr>
          <tr><td><b>Weighted score</b></td><td>100</td>${Object.values(a.cands).map(c => `<td><b>${score(c)}</b></td>`).join("")}</tr></tbody></table>
        ${Object.entries(a.cands).map(([k, c]) => `<p class="note"><b>Candidate ${k.slice(1)}:</b> ${esc(c.note)}</p>`).join("")}
        ${allFail ? `<p class="stale">No winner: every candidate failed a mandatory check.</p>` : ""}</div>
      <div><div class="sect">1 · Pick a base</div>
        <div class="opts" role="radiogroup">${Object.keys(a.cands).map(k => `<button class="optbtn" role="radio" aria-checked="${base === k}" data-act="dset" data-k="base" data-v="${k}" data-key="ar-base-${k}"><span class="box">${base === k ? "◉" : "○"}</span><span><b>Candidate ${k.slice(1)}</b><br><span class="note">score ${score(a.cands[k])}</span></span></button>`).join("")}</div>
        <div class="sect">2 · Add improvements from the other candidate</div>
        <div class="opts" role="group">${imps.map(i => `<button class="optbtn" role="checkbox" aria-checked="${picks.includes(i.id)}" data-act="ar-pick" data-id="${i.id}" data-key="ar-imp-${i.id}"><span class="box">${picks.includes(i.id) ? "☑" : "☐"}</span><span><b>${esc(i.label)}</b><br><span class="note">from Candidate ${i.from.slice(1)} · runtime ${i.runtime > 0 ? "+" : ""}${i.runtime} ms · memory ${i.memory > 0 ? "+" : ""}${i.memory} MB (estimated)</span></span></button>`).join("") || `<p class="note">No improvements from the other candidate.</p>`}</div>
        <p class="note">Estimate before integration: ${pr} ms · ${pm} MB. Verify reruns the same checks after integration.</p></div></div>
      <div class="dlg-f"><button class="btn" data-act="dclose" data-key="d-cancel">Cancel</button><span class="spacer"></span><button class="btn primary" data-act="arena-integrate" data-key="ar-go" ${allFail ? "disabled" : ""}>Integrate on Candidate ${base.slice(1)}</button></div></div></div>`;
  }
  return renderDialogB();
}

/* ---- options instead of typing: follow-ups and challenges ---- */
function followTextOf(dl) { return [...(dl.followPicks || []), (dl.followNote || "").trim()].filter(Boolean).join(" "); }
function followBox(dl) {
  const picks = dl.followPicks || [];
  return `<div class="sect">Message to ${dl.seat} · pick any, or write your own</div>
    <div class="opts" role="group">${FOLLOW_SUGGEST.map((t, i) => `<button class="optbtn" role="checkbox" aria-checked="${picks.includes(t)}" data-act="fpick" data-v="${esc(t)}" data-key="d-fs-${i}"><span class="box">${picks.includes(t) ? "☑" : "☐"}</span><span>${esc(t)}</span></button>`).join("")}</div>
    <label class="note" for="followin">${picks.length ? "Add a note (optional)" : "Or write your own"}</label><textarea id="followin" class="pkg" style="width:100%;min-height:70px" data-dfield="followNote" data-key="d-follow">${esc(dl.followNote || "")}</textarea>
    ${followTextOf(dl) ? `<p class="note">Sends: “${esc(followTextOf(dl))}”</p>` : ""}`;
}
function challengeText(dl, id) { const c = (dl.ch || {})[id] || {}; return [c.pick || CHALLENGE_SUGGEST[0], (c.note || "").trim()].filter(Boolean).join(" "); }
function challengeBox(dl, x) {
  if ((dl.disp[x.id] || "accept") !== "challenge") return "";
  const c = (dl.ch || {})[x.id] || {}, pick = c.pick || CHALLENGE_SUGGEST[0];
  return `<div class="opts" role="radiogroup" aria-label="Challenge for ${x.id}"><span class="note">Challenge sent to ${x.seat} · pick one</span>
    ${CHALLENGE_SUGGEST.map((t, i) => `<button class="optbtn" role="radio" aria-checked="${pick === t}" data-act="ch-pick" data-id="${x.id}" data-v="${esc(t)}" data-key="m-${x.id}-ch${i}"><span class="box">${pick === t ? "◉" : "○"}</span><span>${esc(t)}</span></button>`).join("")}
    <input type="text" data-chnote="${x.id}" data-key="m-${x.id}-chnote" placeholder="Add your own words (optional)" value="${esc(c.note || "")}"></div>`;
}

S = loadSaved() || initialState();
render();
