# Paseo Flows · progress journal

The source spec is `Paseo-Flows-Handoff.md`. Felipe uploaded it. A copy is in `~/Downloads/Paseo-Flows-Handoff.md`. It is not in this repo.

## Current state

| Field | Value |
|---|---|
| Current milestone | Step 5 done: per-seat worktrees, the 2026-12-15 decisions, and a live Arena + Interrogate run in a scratch repo (8 of 8 sessions). Waiting for review. No commit. |
| Draft under review | None |
| Last accepted revision | C r1 · `prototypes/accepted/C-operations.r1.html` · sha256 `32f088db74d3…` (B r2 · `prototypes/accepted/B-research.r2.html` · `ce096bcabd2e…`; A r1 · `prototypes/accepted/A-navigation.r1.html` · `6c537fad5428…`) |
| Next unblocked step | Felipe reviews step 5 and the new issues 29–31. A staging run needs the remote job contracts in `docs/remote-job-contract.md`. |
| Blocked on | Nothing. |

## Drafts and accepted snapshots

- A draft is the working file `prototypes/<X>-<name>.html`. Its revision is in the `<title>` tag and in this journal.
- When Felipe approves a revision, copy the file to `prototypes/accepted/<X>-<name>.r<N>.html`. Record the approval below. Do not edit accepted copies.
- Screenshots go in `prototypes/screenshots/<X>-r<N>-*.png`. Each run of the test overwrites them.

## Reproduce

```sh
# one-time: browser harness outside the repo
mkdir -p /tmp/pwtest && cd /tmp/pwtest && npm i -D playwright && npx playwright install chromium
# run the Prototype A walkthrough (23 checks, screenshots, console errors); BROWSER=webkit for Safari
npx playwright install webkit
cd <repo> && NODE_PATH=/tmp/pwtest/node_modules node prototypes/tests/A-walkthrough.cjs
# run the Prototype B walkthrough (22 checks)
NODE_PATH=/tmp/pwtest/node_modules node prototypes/tests/B-walkthrough.cjs
# Prototype C is assembled from prototypes/src-c (A's CSS + c_extra.css + c_script.js). Edit the sources, then rebuild:
python3 prototypes/src-c/assemble_c.py r1
# run the Prototype C walkthrough (19 checks)
NODE_PATH=/tmp/pwtest/node_modules node prototypes/tests/C-walkthrough.cjs
# step 1 probe (off by default; needs PASEO_FLOWS_PROBE=1 in the plugin env): see docs/step1-capabilities.md
cd plugin && npm install && npm run typecheck && paseo plugin reload paseo-flows
# plugin client checks (9) against the real web client: start the test-only servers, run, stop them
node tests/wsproxy.cjs & python3 tests/spa.py &   # first run: connect to 127.0.0.1:8798 and allow only paseo-flows, saving /tmp/pwtest/paseo-state.json
NODE_PATH=/tmp/pwtest/node_modules node tests/plugin-client-walkthrough.cjs; pkill -f wsproxy.cjs; pkill -f spa.py
# B walkthrough on fakes: plugin must be in dry run (touch ~/.paseo-flows/dry-run); see the step 4 line below
# step 3 live test (real agents, ≤6 sessions, needs Felipe's approval): tests/plugin-b-live.cjs, run in stages
# step 3 live permission check (ONE Haiku session; dry run off; a proposed draft with a scratch workspace origin and agentId ""):
#   DRAFT_ID=draft-xxxx NODE_PATH=/tmp/pwtest/node_modules node tests/plugin-perm-live.cjs
# engine and plugin tests (166): cd plugin && npx vitest run
# step 4 walkthrough on fakes (24 checks, results prototypes/screenshots/step4-results.json): same servers and dry run, then
#   NODE_PATH=/tmp/pwtest/node_modules node tests/plugin-b-walkthrough.cjs
# step 4b C walkthrough on fakes (9 checks, results prototypes/screenshots/step4c-results.json): same servers and dry run, then
#   NODE_PATH=/tmp/pwtest/node_modules node tests/plugin-c-walkthrough.cjs
# step 5 walkthrough on fakes (9 checks, results prototypes/screenshots/step5-results.json, screenshots step5-*.png): same servers and dry run, then
#   NODE_PATH=/tmp/pwtest/node_modules node tests/plugin-arena-walkthrough.cjs
# recovery runbook (commands tested on DB copies): docs/runbook.md
# step 4 live (approved sessions only; scratch repo with .paseo/flows/scripts/wait-file; dry run off): stages
#   profiles, plan, launch, allow, status, checknow, merge, fork of tests/plugin-step4-live.cjs (ORIGIN_AGENT, SERVER_ID; SEAT, EXPECT, FLOW per stage)
# step 5 live (approved sessions only; scratch git repo opened as a Paseo workspace; dry run off): stages
#   profiles, plan (GOAL), arena, interrogate, allow (SEAT), pick (PICK), merge (WINNER, LOSER), status of tests/plugin-step5-live.cjs (ORIGIN_AGENT, SERVER_ID, FLOW)
# open the prototypes
open prototypes/A-navigation.html prototypes/B-research.html prototypes/C-operations.html
```

## Step 0 · existing state (2026-12-14)

**Repository.** The repo had one commit, `.gitignore` only. It has no AGENTS.md, CLAUDE.md or code. Branch `tough-bat` is a Paseo worktree.

**Versions found.**

| Item | Version |
|---|---|
| Paseo CLI | 0.21.3 |
| pstack | 0.15.50 (`~/.claude/plugins/cache/cursor-plugins/pstack/0.15.50`) |
| pstack model config | `~/.claude/rules/pstack-models.md`, budget small (medium) |
| Node | 22.18.0 |
| Browser test | Playwright 1.66.0 with Chromium 160.0.8195.19 and WebKit, headless, in `/tmp/pwtest` |

**Missing inputs.** None of these block the prototypes.

- The earlier `Paseo-Flows.html` demo. A search of `~` (depth 5) found nothing.
- The design appendix as a separate file. The appendix is inside the handoff, so nothing is missing.
- Live credentials, remote lock and job contracts, and remote APIs. Step 4 needs them.

**Verified versus proposed.** A source for "verified" is the local `paseo-plugin` skill (`~/.claude/skills/paseo-plugin/SKILL.md`). Nothing below was tested against a running client yet. Step 1 does that.

| Capability | Status | Note |
|---|---|---|
| Plugin screen, sidebar item, slash command, RPC, subscription, settings | Documented | `addScreen`, `addSidebarHeaderItem`, `handle(defineRpc)` and others |
| Agent create, send, wait, logs, archive | Documented, CLI present | `paseo run/send/wait/logs` |
| Heartbeats and schedules | Documented | Paseo MCP tools exist for both |
| Client UI technology | **Constraint** | Plugin client UI uses React Native primitives. It cannot use DOM elements, `<svg>` or `react-native-svg`. |
| Graph canvas with arrows | **Risk, untested** | See the client UI constraint. The fallback is the dependency-ordered list. The prototype has this list. |
| Read the selected message and origin agent ID | Proposed | Step 1 must prove it |
| Delivery receipt for a message to an agent | Proposed | Step 1 must prove it |
| Engine, SQLite, outbox, waits, merge | Proposed | Everything in the design appendix is proposed |

**Fixtures.** They are inline in `prototypes/A-navigation.html` (`FIXTURES`). All data is simulated. The clock is fixed at 14:20.

| Flow ID | Workspace | Purpose |
|---|---|---|
| `fl-research` | `french-data` | B1 done, B2 running, B3 needs input, synthesis pending, fork and join |
| `fl-large` | `french-data` | 16 nodes, nested forks (France, Germany), one long title, one queued seat |
| `fl-pipeline` | `data-ingest` | Deploy waits on a lock that another job holds. No model is active. |
| `fl-eu-pilot` | `research-eu` | A second workspace. Its R3 asks a question that is almost the same as B3's question. |

Stable IDs: `ws-*` workspaces, `fl-*` flows, node IDs (`B1`, `B2`, …), `in-*` inbox items, `ag_*` agent IDs. The demo toolbar has two scenarios, Default and Empty inbox. Reset restores the clean state.

## Decisions

| Date | Decision | Reason |
|---|---|---|
| 2026-12-14 | Prototype uses zero external assets and no CDN | The handoff forbids network access |
| 2026-12-14 | Layout is a deterministic layered algorithm, not hand-placed coordinates | Collapsing a group needs a new layout. The same input always gives the same picture. |
| 2026-12-14 | Code split: `FIXTURES`, pure `reduce(state, event)`, `render(state)` | The handoff asks for scenarios that can become tests |
| 2026-12-14 | When the flow opens, zoom is 80% or more. The view starts at the left edge of the flow, or centers on the step that matters. **Fit** shows the whole flow. | At 43–61% the card text was too small to read |
| 2026-12-14 | An answer sent while all model slots are busy puts the seat in **Queued**, not Running | The capacity is 3 and the fixture uses 3. The UI must not invent a free slot. |
| 2026-12-14 | Below 760 CSS px the UI shows the list layout. A 200% zoom on a 1440 px window also gives the list. | One breakpoint serves phones and browser zoom |

| 2026-12-14 | Default view is **Graph** | Felipe's answer at the A review |
| 2026-12-14 | Seat cost shows tokens (in, out, cache reads) and active model time for every seat. A $ figure appears only when the provider reports an API charge. Subscription seats show "No per-call charge". The flow header shows the totals. | Felipe asked for cost in seat info. The handoff forbids invented billing and inferring subscription charges from API prices. |
| 2026-12-14 | Concurrency is per flow (plan "max seats at once"). The Models chip shows this flow's slots and the count in all flows. | The handoff YAML puts `activeTurns` in a template's limits |
| 2026-12-14 | Fork edges are dashed and record history only. They never block scheduling. | Contract 5: "Keep history separate from execution dependencies" |
| 2026-12-14 | Agent questions carry options. Each question is single-pick or multi-pick. A free-text box is always present, as the answer or as a note. Send shows the exact text before sending. | Felipe: typing every answer is slow. Options must not block an answer they do not cover. |
| 2026-12-14 | B builds its own file. A r1 stays frozen. B reuses A's CSS and layout code. | Accepted snapshots must not change |
| 2026-12-14 | Merge findings start as **Accept** | Felipe's answer at the B r2 review |
| 2026-12-14 | Fork follow-ups and merge Challenge replies offer suggested options plus free text | Felipe's answer at the B r2 review |
| 2026-12-14 | C pipeline is simulated per minute. External checks run every 2 min with no model. Lost telemetry backs off and shows **Unknown**, never success. | Handoff: an unknown state is not success. Waiting must not use a model slot. |
| 2026-12-14 | Wait policy is per session: Sleep, Checkpoint, or Keep warm (30 min ping, budget cap). A cache lifetime under 30 min disables Keep warm. An unknown lifetime marks the effect unverified. No billing figure is shown. | Handoff forbids invented savings and inferring subscription charges |
| 2026-12-14 | Cancel monitoring and Request remote cancellation are two separate actions | Stopping the watch must not imply the remote job stopped |
| 2026-12-14 | Editing a profile creates a new version. Running seats keep their pinned version. | Handoff: a running flow must not change under the user |
| 2026-12-14 | C state persists in localStorage, with JSON export and import | Handoff asks for persistence in C |
| 2026-12-14 | Three layers. **Strategy** (partition, dependencyGraph, competing, adversarial) is fixed code and owns the decision screen. **Template** (YAML) picks a strategy, seats, limits and gate. **Profile** (YAML, versioned) sets provider, role and access for one seat. Profiles never change the UI. | Answers Felipe's question at the C review. Matches handoff contract 3. |
| 2026-12-14 | Plugin code lives in `plugin/` in this repo | Felipe's answer before step 1 |
| 2026-12-14 | Step 1 may install a dev plugin `paseo-flows` on the local daemon only | Felipe's answer before step 1 |
| 2026-12-14 | Step 1 may start up to 4 short disposable agent sessions on small models, archived after | Felipe's answer before step 1 |
| 2026-12-14 | The strategy, template and profile layers are explained in the real plugin UI, not in a C r2 | Felipe's answer before step 1 |
| 2026-12-14 | Plugin id `paseo-flows`, installed by path from `plugin/` on the local daemon | Step 1 |
| 2026-12-14 | Cost display changes from the approved screens: tokens and model time per seat; plan-window use per flow from `providers.listUsage()`; $ only for an account the host reports as API-billed | Both of Felipe's accounts are subscriptions. Codex reports no $; Claude's `totalCostUsd` would imply a subscription charge. |
| 2026-12-14 | External checks (CI, lock, job status) will not depend on the Paseo SDK; agent wakes run inside hooks or RPCs | Plugins get `paseo` only inside handlers (risk R1) |
| 2026-12-14 | Client UI tests drive the real web client through a test-only Origin proxy on 127.0.0.1, stopped after each run | Felipe approved it after step 1 |
| 2026-12-14 | The origin conversation opens embedded (`AgentChat`); native `navigation.openAgent` only when the host provides it | `navigation` was missing in Felipe's desktop app |
| 2026-12-14 | Engine is event-sourced: `reduce(state, event)` returns state and commands; SQLite stores events (unique key) and an outbox (unique opKey) in one transaction; state is rebuilt by replay | Contract 5: dedupe, project and enqueue in one transaction; replay after restart |
| 2026-12-14 | A command that may have taken effect is inspected, never replayed blindly; inconclusive inspection marks the step unknown and enqueues a reconcile | Contract 5: lost receipts |
| 2026-12-14 | Waits are checked at once when they start, then every 2 min; failures back off 4, 8, 16 min with deterministic jitter; paused flows keep checking | Contract 4 |
| 2026-12-14 | Tests use vitest (dev only) with a fake remote and fake clock; a crash is simulated by reopening the SQLite file | Step 2 asks for tests without live providers |
| 2026-12-14 | A follow-up or an answer is a new attempt (`via: send`) on the same agent; a fork is a new node in a new plan revision | Handoff step 2: "Model a follow-up as another attempt and a fork as a new node" |
| 2026-12-14 | Pause holds launches and sends that have not started; cancel drops them. Checks continue while paused | No unmanaged sessions after cancel; Contract 5 pause semantics |
| 2026-12-14 | A gate approves only by the option `Approve`, snapshots upstream digests, and reopens if one changes before the steps after it finish | Prevents deploying an unauthorized digest |
| 2026-12-14 | Outbox rows are claimed atomically; drain is single-flight; a command that never takes effect stops after 3 tries and asks for reconciliation (`op.reconciled`) | Advisor review of step 2 |
| 2026-12-14 | A worker reports by ending its turn with a fenced `flow-report` JSON block (done with findings, question with options, or failed). The plugin reads it from the timeline at `agent.turn.after` | Felipe's answer before step 3. No `agent.open.before` hook, so his open agents are not reopened |
| 2026-12-14 | Step 3 may use up to 6 short live sessions (Haiku plus one small Codex), archived after | Felipe's answer before step 3 |
| 2026-12-14 | A tool permission is an engine fact (`permission.requested`, `permission.answered`, `permission.resolved`). It shows as an Inbox and inspector action with Allow and Deny (a note goes with Deny). The seat keeps its model slot while it waits. | Felipe's choice for issue 12 |
| 2026-12-14 | The plugin learns of permissions from the `agent.permission.before/after` hooks, and a poll of `pendingPermissions` at start and every 30 s catches missed hooks. The adapter answers only a request that is still pending, so a request answered in the Paseo chat is never answered twice. | Hooks are observe-only and can be missed during a reload |
| 2026-12-14 | Usage is recorded per attempt from `lastUsage` at turn end and summed per seat and per flow. No $ is shown: both accounts are subscriptions and the provider's $ is an estimate. Seats show "No per-call charge on a plan account" or "Cost not reported by provider". | Decision of 2026-12-14 on cost; never invent prices |
| 2026-12-14 | A flow whose steps all ended but whose outputs are not delivered stays active as **Ready to merge**. It can be closed without merging. | Issue 14 |
| 2026-12-14 | A fork with no dependencies is drawn in its source's column, right below it, with a short vertical history edge | A fork in the next column crossed the join edges (issue 15) |
| 2026-12-14 | **Scope narrowed after reviewing lerenn/paseo-playbooks.** Flows keeps chat-made plans, the findings merge and the deterministic engine. Step 4 uses script steps for waits (not custom CI and lock adapters) and a typed report agent tool (not the fenced block). No LLM manager. Playbooks has no license: borrow ideas, never code. | Felipe chose "narrow". Playbooks already covers fixed YAML pipelines, fallback and quota pacing. |
| 2026-12-14 | **Script source rule.** A wait step runs only a script from the origin workspace's committed folder `.paseo/flows/scripts/`. The plan names it (`adapter: {script, args}`). The name has no `/`, `\\`, `..` or leading dot. The file must be a regular, executable file inside the folder (real path, no symlink) and tracked by git. The preview shows path, content and sha256. Launch pins the sha256; a later check fails the step if the file changed. It runs with argv (no shell), cwd = the workspace, no stdin, PATH and HOME only, 5 min timeout. Dry run never reads or runs a script. | Scope narrowed; no custom CI or lock adapters. Arbitrary paths or uncommitted files would run unreviewed code. |
| 2026-12-14 | **Script exit codes.** 0 = done. 75 = not yet: the step keeps waiting, the next check comes after 4, 8, then every 16 min, and an unchanged last output line for 30 min shows the stall warning. Any other code or a timeout = failed. The last non-empty stdout line (200 chars) is the reason. Each check is an outbox command; a crash mid-check runs it again, so scripts must be read-only checks. Check now is an idempotent user event; it never starts a second check while one runs. | Brief for step 4. Backoff on not yet keeps local polling light. |
| 2026-12-14 | **Cost label** (replaces the "no $" part of the usage decision). Seats and flows show tokens, plus "$X equivalent · not a charge on a plan account" when the provider reports a $ figure. Without one: "Cost not reported by provider". | Felipe's answer for step 4 |
| 2026-12-14 | **Report agent tool.** Flows seats get a `flow_report` tool through `agent.open.before` (only agents with `flow.id` metadata). Its input is a flat object, validated with `ReportSchema` (a union root is not a valid tool schema). The report is stored per agent and turn; a repeated call replaces it. At `agent.turn.after` the tool report wins; the fenced block is the fallback. Launch pre-approves `{kind: mcp, server: paseo, tool: flow_report}` (Claude's name `mcp__paseo__flow_report`, seen live). Because of this hook, a plugin start, stop or reload reopens every open agent before its next prompt (a running turn is not interrupted). | Closes issue 11 |
| 2026-12-14 | **Night run answers:** step 4 continues on fakes (C walkthrough, restart mid-wait, stop rules, runbook); the remote service is simulator and read-only only, with missing contracts listed; 1 small Codex session allowed; local checkpoint commits, never pushed; step 5 may start on fakes only. | Felipe, before the night run. See `docs/night-run.md`. |
| 2026-12-14 | **Remote jobs are read-only.** Flows reads the remote service only through a committed `job-status` script whose last line may be a JSON status object (`StatusLineSchema`). Acquire, renew, submit, deploy and cancel are not built; the simulator plays them. A check is re-run after a crash, so it must never write. | Felipe: simulator and read-only path only; never infer production commands. `docs/remote-job-contract.md` |
| 2026-12-14 | **Stop rules.** A check can raise a blocker: lease lost (was ours, now not, or expired, unless the same check reports the run ended), unknown submission, stale authorization, failed data check. While any blocker is open, no gate can be approved and no step after a gate starts. Waits keep checking. A blocked step never counts as done. Only a later check that proves the opposite clears a blocker. The Inbox offers Recheck now (runs the check at once) and Stop the release (cancels every release step not yet done). | Handoff step 4: these facts must prevent further release actions. Unknown is never success. |
| 2026-12-14 | **Stale authorization** = the revision a check reports (`revision`) is not among the digests the gates before that step approved. Also kept: an approval on an old question version is refused, and a changed upstream artifact reopens the gate. A blocker on a step still running under an approval revokes that approval: the gate asks again once the blocker clears. A blocker on a finished step (failed data check) revokes nothing. | Felipe's "stale permissions" has several readings; this one ties the authorization to what actually runs |
| 2026-12-14 | A status line with progress, a lease or a submission keeps the 2 min check interval; plain not-yet scripts still back off to 16 min | A lost lease must show within minutes (Contract 4: poll every 2 min) |
| 2026-12-14 | **Templates are plan generators, not an engine.** `arena@v1` and `interrogate@v1` (`shared/templates.ts`) emit ordinary seats, gates and joins. The engine reads only node fields: `role` (pinned "id@vN" from `plan.roles`) and `select` (a selection gate). A role override is pinned as the next version (`judge@v2`). The stored plan carries the template version and the roles, so a running flow never changes. | Handoff step 5: compositions of existing primitives; versions pinned like profiles |
| 2026-12-14 | **Arena fairness and isolation.** Candidates have the same task, inputs and role (refused otherwise) and no path to each other. Their order behind labels A, B is seeded by the draft id, so the stored plan fixes it. Until the pick: no follow-up or fork of a candidate, and no profile, provider, model or cost label on cards, inspector or comparison. A plan cannot redefine a built-in role under its version or drop a capability it requires. The judge's brief holds each candidate's summary and findings under its label only. The verifier is a new launch and gets only the selected candidate. The pick is a gate whose options are the finished candidates plus Reject (no winner); nothing is picked or merged automatically. | Handoff: candidate isolation, fair comparison, explicit selection, independent verification |
| 2026-12-14 | **Launch admission** (`admitPlan`, run at launch, not on replay): the operator cap is 12 launches and a plan cannot raise it; the seats a template expands into must fit `min(plan.launchBudget, 12)`; dispatch still counts every launch. | Handoff: the coordinator cannot bypass the managed launch budget through a delegated workflow. Kept out of the reducer so flows stored earlier replay unchanged. |
| 2026-12-14 | **Isolation fails closed.** A seat whose profile access is `isolatedWorktree` or `disposableTestCopy` launches with an isolation key (`flow/attempt`). Dry run simulates the copy. Live, plan check refuses it and `PaseoAdapter` refuses the launch, until worktree creation is built. This also refuses a live pipeline with `builder` or `challenger`. | Contract 3: "Block unsafe launches when isolation is unavailable" |
| 2026-12-14 | **Capabilities.** A role's `requires` refuses a seat whose provider or host lacks it; a role's `pstack` instruction goes only to providers with pstack skills, others get the plain brief and a plan-check warning. Table: Claude has pstack on this host, Codex has none (static, `shortcut:` comment). | Contract 2: adapt the brief, show what is missing, never substitute providers silently |
| 2026-12-14 | ~~Merge is unchanged for templates: the losing candidates' findings appear in the merge preview like any done seat.~~ Replaced on 2026-12-15 (below). The preview still needs a human, and Accept stays the default. | Smallest change; revisit if the preview gets noisy |
| 2026-12-15 | **Morning answers:** (1) a release permission is stale when a check reports a revision the gate did not approve (fail closed, no time expiry); (2) a blind Arena candidate may ask a question, the answer reaches only that candidate and the card says so; (3) after the pick the merge preview shows only the winner's findings; (4) live builder/challenger seats stay refused until per-seat worktrees exist (issue 22); (5) build per-seat worktrees on fakes, then a live Arena + Interrogate test with up to 8 sessions (5 Haiku, 3 Codex) in a scratch repo. | Felipe, 2026-12-15 |
| 2026-12-15 | **Stale** (answer 1, already built): a release permission is stale when a check reports a revision the gate did not approve. It fails closed and never expires by time. Test: `server/engine/stops.test.ts` "a deployed revision you did not authorize is a stale authorization". | Felipe, 2026-12-15 |
| 2026-12-15 | **Blind questions** (answer 2): a blind candidate may ask. The answer goes to that candidate's session only. The Inbox card and the Arena column say "Only this candidate gets this answer." Test: `arena.test.ts` "a blind candidate's question is answered to that candidate only". | Closes issue 26 |
| 2026-12-15 | **Winner-only merge** (answer 3): a candidate enters the merge only when its selection gate is done and picked it. Losers, and every candidate after "No winner", stay visible in the Arena view. Judge and verifier findings still merge. Rule in `mergeBasis` (`shared/delivery.ts`). | Felipe, 2026-12-15 |
| 2026-12-15 | **Per-seat worktrees** (answers 4 and 5): an isolated seat runs in its own background worktree workspace, branched off the origin checkout (`flows/<flow>/<step>-<n>`); the verifier branches off the picked candidate. The workspace is created with `idempotencyKey` = launch opKey and found again by key or branch after a crash; the agent uses `<opKey>/agent`. Every isolated seat gets the same copy rules (commit before you report), so prompts stay identical. Cleanup: an outbox op archives the copies when the flow ends done or cancelled; a done flow with a failed step keeps them. Live refusal lifted only when the origin is a git checkout. Runbook: "Seat worktrees". | Closes issue 22; Contract 3 |

## Step 5 live test: results (2026-12-15)

Scratch repo `/tmp/flows-step5-scratch`: `sum.js` with an off-by-one in `sumFirst` and a failing `node --test`. Results `prototypes/screenshots/step5-live-results.json` (17 of 17), screenshots `step5-live-*.png`, script `tests/plugin-step5-live.cjs`.

- **Sessions.** 8 of 8: Haiku 5 (origin, candidate A, judge, reviewer R2, reproducer), Codex `gpt-6-luna` 3 (candidate B, verifier, reviewer R1). Profiles: builder, lead, verifier on Haiku; challenger on Codex.
- **Arena `flow-ee2a647c`.** A and B each ran in its own worktree workspace and committed on its own branch (4bc9e86, 8243c21). Same brief for both. The judge brief and transcript name no provider. Comparison and Inbox showed labels only until the pick. A picked in the Inbox; the verifier's worktree started at A's commit and confirmed `node --test` 2 of 2. Merge basis A, judge, verify (no B); delivered once.
- **Interrogate `flow-72513e6d`.** Same origin. R1 and R2 reviewed A's commit in their own copies; the reproducer reran every finding on a clean copy: 5 confirmed (for example `sumFirst([1,2],3)` gives NaN). Merge delivered once.
- **Isolation and cleanup.** Every seat agent's cwd was its own worktree; none ran in the origin. Each flow ran one cleanup op at done: 6 seat workspaces archived and their folders removed; 6 `flows/*` branches kept. Origin `git status` clean, HEAD unchanged.
- **Prompts.** All seats reported via `flow_report`, Codex with no prompt. Denied 6 prompts: temp files under `/tmp`, `pkill`, and an `n = Infinity` run that never ends.
- **After.** All agents, the scratch workspace and both scratch projects archived or deleted; `/tmp` folder removed; dry run restored and plugin reloaded; test servers stopped. flow-cf3b9b52 and flow-27bd402a untouched; DB copies replay the same with HEAD code except the new arena flow (winner-only basis).

## Open issues

1. The arrow graph may not be possible in the Paseo client (React Native, no SVG). Step 1 must test this. The list view is the fallback.
2. A and B keep state in memory only. C persists to localStorage and JSON files.
3. The conversation is an overlay inside Flows. The real plugin may need to open the native Paseo agent screen. Step 1 decides this.
4. B adds an Advance +10 min control. Times in the other fixture flows stay static. The pipeline's next check follows the clock.
7. B's layout draws branch-to-join edges through the fork group box. It is readable, but not clean. Decide in C or in the real build.
8. Closed: Felipe keeps Accept as the merge default.
10. Felipe found the profile and template model unclear ("they show different UIs, how fixed are they"). The real UI must explain it: strategy, template, profile. See the 2026-12-14 decision.
11. Closed. Seats report through the `flow_report` agent tool; the fenced block is the fallback. Proven live with Claude Haiku and Codex gpt-6-luna. Codex pre-approval of the tool is not verified (its first launch predates the fix).
12. Closed. Permission prompts show in the Inbox and the inspector with Allow and Deny. Proven live: a Haiku seat's Write prompt was allowed in Flows and the seat finished with a parsed report.
13. Closed. Usage per attempt, seat and flow is in the snapshot and on cards, inspector and flow bar. Live numbers match `paseo inspect`. Model time per seat is not recorded yet.
14. Closed. See the Ready to merge decision.
15. Closed. Drafts have Delete draft (with a confirmation). Fork edges no longer cross (unit test `client/graph-layout.test.ts`).
16. A flow launched without an origin chat (agentId "") has no parent agent. Only the live permission test uses it. Merging such a flow fails, because there is no chat to deliver to.
9. Replaced by script-step waits (step 4). A CI or lock check is a committed read-only script in `.paseo/flows/scripts/`.
17. Remote jobs: all six contracts are missing (status, lock, submission correlation, deployed revision, cancellation, output validation). Questions for the owners: `docs/remote-job-contract.md`. Only the simulator and the read-only script path exist.
18. Model heartbeats (Keep warm: a status-only turn every 30 min, budget cap, owned Paseo heartbeat) are not built. `budget.pings` exists but nothing uses it. Wait checks and lease expiry are tested; heartbeat expiry is not.
19. The Reconcile card (inspector and merge) is typechecked but not driven in a browser: dry run never produces an uncertain operation. The engine path (`op.reconciled`) is covered by tests.
21. A real status script must not report `revision` yet: gate approvals hold report digests, not image digests, so any real revision would raise a stale authorization (fails closed). See `docs/remote-job-contract.md`, "Known limit".
20. The dry-run remote job simulator lives in memory. A plugin reload resets it: the backfill holds eu-west again and a run is resubmitted.
22. Closed. Each isolated seat gets its own Paseo worktree workspace (decision "Per-seat worktrees"). Live, isolated seats are admitted only when the origin is a git checkout.
23. `PROVIDER_CAPS` is a static table. A third provider or another host needs a probe.
24. Arena has no graft or integrate seat (handoff YAML `integrate: builder`). The pick goes straight to verification. Role overrides have no UI: they come from the template input only.
26. Closed. A blind candidate may ask; only that candidate gets the answer, and the cards say so (2026-12-15 decision).
27. Two different overrides of one role both become `v2` (version = built-in + 1). Pin overrides in a store, like profiles, before overrides get a UI.
28. Contract 2 asks to pin the pstack revision and hash for referenced instructions. Role `pstack` text names skills of pstack 0.15.50 without a hash.
29. Blindness gap: a permission card shows the tool name, and Codex tools are named `CodexBash`, so a blind candidate's provider shows in the Inbox. Hide or normalize tool names on a blind candidate's card.
30. Blindness gap: Claude seats add a `Co-Authored-By: Claude Haiku` trailer to their commits, and the judge can read commits with `git show`. Strip trailers in the copy rules, or give the judge diffs only.
31. Seat branches `flows/<flow>/<step>-<n>` stay after cleanup (by design, they hold the work). Nothing deletes them yet; see the runbook.
25. The arena demo reuses the research demo's goal text. A real arena needs a code task and a repo copy.
5. Safari moves focus to buttons only with Option+Tab, unless the user changes a Safari setting. This is platform behavior.
6. Plain scroll pans the canvas. Pinch or ⌘-scroll zooms. Real trackpad feel is not tested in headless runs.

## Review log

| Date | Milestone | Revision | Result |
|---|---|---|---|
| 2026-12-14 | A | r1 | Sent for review. 23 of 23 checks pass in Chromium and in WebKit. No console errors. |
| 2026-12-14 | A | r1 | **Approved** by Felipe. Default view: Graph. Next action: "mostly" obvious. Change request: add cost to seat info (done in B). |
| 2026-12-14 | B | r1 | Sent for review. 20 of 20 checks pass in Chromium and in WebKit. No console errors. A r1 tests still pass. |
| 2026-12-14 | B | r2 | Felipe asked for option answers instead of typing. Inbox and conversation questions now have options and free text. 22 of 22 checks pass in Chromium and WebKit. |
| 2026-12-14 | B | r2 | **Approved** by Felipe. Fork and partial merge done without help: yes. Routing predictable: yes. Keep Accept as default. Options also for fork follow-ups and Challenge replies (done in C). Frozen as `prototypes/accepted/B-research.r2.html`. |
| 2026-12-14 | C | r1 | Sent for review. 19 of 19 checks pass in Chromium and WebKit. A and B tests still pass. Sources in `prototypes/src-c/`. |
| 2026-12-14 | C | r1 | **Approved** by Felipe, with the Paseo implementation. He tried all six paths. Question: how profiles work and why flows look different. Frozen as `prototypes/accepted/C-operations.r1.html`. |
| 2026-12-14 | Step 1 | server | Server-side capability checks done with 4 live sessions. Matrix: `docs/step1-capabilities.md`. Client checks pending Felipe. |
| 2026-12-14 | Step 1 | client | Felipe's check: 6 of 7 worked; Open origin chat missing in desktop. Fixed with embedded AgentChat. Automated client checks 9 of 9 pass. Permission flow proven (session 5). Step 1 done. |
| 2026-12-14 | Step 2 | engine | Engine, store, runner and fakes in `plugin/server/`. 50 of 50 tests pass; typecheck clean. Exactly-once tests assert raw remote calls, because the fake deduplicates by opKey. Report: `prototypes/screenshots/step2-engine-tests.json`. |
| 2026-12-14 | Step 3 | dry run | Client screens in `plugin/client/`. B walkthrough on fakes: 16 of 16 in the real web client. `composeDelivery` moved to `shared/delivery.ts`. |
| 2026-12-14 | Step 3 | live | 5 of 6 Haiku sessions. 7 worker turns, all reports parsed. Page and plugin reload mid-run: no duplicate launch. Merge delivered once. Fixed: a follow-up on a done flow was never sent; the delivery carried ids only (origin could not use it). 61 of 61 tests; walkthrough 16 of 16 after the fixes. All agents archived; dry run restored. |
| 2026-12-14 | Step 3 | issues 12–15 | Permissions, usage, Ready to merge, draft delete and fork layout. 76 of 76 tests; typecheck clean; audit finds only `client/web.ts`. B walkthrough 20 of 20 on fakes. Live: 1 Haiku session (6 of 6 used). Write prompt allowed in the Flows Inbox; seat done; usage equals `paseo inspect` (6 in, 103406 cache, 827 out). Two earlier launches failed before creating an agent: the daemon rejects a parent that is missing or archived. Agent and scratch workspace archived; dry run restored. |
| 2026-12-14 | Step 4 | item 1 | Inbox tab counts merge items too (`inboxCount`). `server/engine/reduce.ts` split into `nodes`, `gates`, `waits`, `schedule` (no behaviour change). Removed permission hooks that every `flows.watch` subscription registered again. 76 of 76 tests; typecheck clean. |
| 2026-12-14 | Step 4 | item 2 | `flow_report` agent tool (`index.server.ts`, `FlowsRuntime.recordToolReport`, store migration 3 `tool_reports`). Offered only to agents with `flow.id` metadata. The tool report wins at `agent.turn.after`; the fenced block is the fallback. A repeated call replaces the stored report. Tool input is a flat object (a union root is not a valid tool schema), validated with `ReportSchema`. Pre-approval via `toolPolicy` is unverified until the live run. 82 of 82 tests. |
| 2026-12-14 | Step 4 | item 3 | Script waits: `server/scripts.ts` (inspect, list, run), `adapter: {script, args, sha256}` (string kept for replay; launch refuses it), sha256 pinned at launch, `wait.check_now`, dry presets (`flows.dev-check`), `flows.scripts` RPC. Copies of the live and dry DBs replay unchanged (1 and 15 flows). 99 of 99 tests. |
| 2026-12-14 | Step 4 | items 4–5 | Wait card shows the script, exit and next check; inspector `WaitPanel` (`client/wait.tsx`) shows script, path, pinned sha256, last output, last exit, next check, Check now and dry presets. Plan preview shows each script's path, sha256 and content, with Add wait and Remove. Cost label: tokens plus "$X equivalent · not a charge on a plan account"; "Cost not reported by provider" without $. 101 of 101 tests. |
| 2026-12-14 | Step 4 | item 6 | Audit finds only `client/web.ts`. `paseo plugin reload paseo-flows`: running. Walkthrough on fakes, 24 of 24 (four new S4 checks: plan-preview scripts, wait card with Check now and three presets, cost label, Inbox count). Results `prototypes/screenshots/step4-results.json`, screenshots `step4-*.png`. Test servers stopped. |
| 2026-12-14 | Step 4 | live + review | Live in scratch repo `/tmp/flows-step4-scratch`: 3 of 4 Haiku sessions (origin, B1, fork B1a), 1 of 1 Codex (B2, gpt-6-luna). Both providers reported via the `flow_report` tool, none via the block. The first launch used the wrong pre-approval ref, so both tool calls asked permission (allowed in the Flows Inbox); after the fix the Haiku fork reported with no prompt. Wait W1 showed not yet (exit 75, "waiting: no ready file yet"); after `ready` was created, Check now turned it done (exit 0). Merge delivered once (one outbox row, 1 try, one "Flow update" in the origin chat). Results `prototypes/screenshots/step4-live-results.json` (9 of 9). 101 of 101 tests; typecheck clean; walkthrough 24 of 24. Agents and workspace archived, scratch project deleted, `/tmp` folder removed, dry run restored, test servers stopped. flow-27bd402a stays in the live DB. |
| 2026-12-14 | Step 4b | item 1 | remote job simulator `server/remote-job-sim.ts` (status, lease hold/renew/expiry/steal, submission by key, deployed revision, cancel, data check, outage). Flows only reads it through `run(args)`, which prints the status line a real read-only `job-status` script would print. `scriptResult` in `server/scripts.ts` parses an optional JSON last line (`StatusLineSchema`); an invalid one is unknown. Fixture `PIPELINE_C`, helper `startC`. Contracts: `docs/remote-job-contract.md` (6 missing). 107 of 107 tests. |
| 2026-12-14 | Step 4b | item 2 | Stop rules in `server/engine/stops.ts`, wired in `reduce.ts` (check, gate approval, blocker answers) and `schedule.ts` (no release step starts while blocked). `Flow.blockers`, `Action.blocker`. A restarted wait gets fresh check opKeys (`Wait.round`); before, a rerun check collided with the old outbox row. Tests first: `server/engine/stops.test.ts` (10). Copies of the live and dry DBs replay unchanged with HEAD and new code (2 and 17 flows). 117 of 117 tests. |
| 2026-12-14 | Step 4b | item 3 | C walkthrough on a fake clock, `server/engine/pipeline-c.test.ts` (9): a 240 min run checked every 2 min with no model slot held (119 run checks, 0 launches or sends during the wait); restart mid-wait resumes on schedule with no duplicate launch, send or check; a crash mid-check re-runs that check once; monitoring continues while paused; cleanup (no wait, no queued or in-flight check, no check in the next hour, no the remote service write) after done, failed, cancelled, paused then cancelled, and lease lost then Stop the release. Fix: `Runner.gate` drops a check whose wait no longer expects it (a check queued before cancel used to reach the remote). Model heartbeats (Keep warm pings) are not built, so their expiry is not tested; lease expiry is (stops test). 126 of 126 tests. |
| 2026-12-14 | Step 4b | item 4 | Operations UI on fakes. Wait card: lease, submission, next check and elapsed for status waits (plain script waits unchanged). Inspector `WaitPanel`: telemetry line (last check, next check, elapsed, no model slot), lease, submission, deployed revision, data check, the step's blockers, and dry presets on the simulated remote side (free or lose the lease, unknown submission, finish the run, finish with failed data, restore). Inbox: `BlockerCard` (Recheck now; Stop the release with a confirmation); a gate shows "Release blocked" and Approve is disabled. Dry run: `server/dry.ts` (adapter moved out of `runtime.ts`), a simulator per flow, New pipeline demo (`template: "pipeline"`). Audit finds only `client/web.ts`. C walkthrough `tests/plugin-c-walkthrough.cjs` 9 of 9 (`prototypes/screenshots/step4c-results.json`, `step4c-*.png`); B walkthrough 24 of 24. 127 of 127 tests. Test servers stopped. |
| 2026-12-14 | Step 4b | item 5 | Recovery runbook `docs/runbook.md`: where data lives, dry run on and off, backup and restore (`sqlite3 .backup` and `.restore`, WAL-safe), event log and outbox queries, reconciling an uncertain operation, recovery after a crash, unblocking or closing a flow. Every command was run against copies in `/tmp/flows-runbook`. New Reconcile card (`client/reconcile.tsx`) in the inspector and the merge panel, because no UI could send `op.reconciled` before. Audit finds only `client/web.ts`. 127 of 127 tests. |
| 2026-12-14 | Step 4b | done | Review fixes: Cancel flow now closes open blockers (a cancelled flow showed live Recheck buttons); a run that ends (failed or succeeded) releases its lease without a "lease lost"; cleanup tests also assert no open blocker or action, plus a new "lease lost, then Cancel flow" case. Docs: a real script must not report `revision` yet (issue 21); restore lists the backup's pending rows first; a reconciled merge is sent again from the preview. At this head: 128 of 128 tests (101 at the start); typecheck clean; audit finds only `client/web.ts`; plugin reloaded; C walkthrough 9 of 9; B walkthrough 24 of 24; live and dry DB copies replay unchanged (2 and 17 flows, checked after item 2). 6 remote job contracts missing. No live session, no commit. Test servers stopped; dry run kept. |
| 2026-12-14 | Step 5 | item 1 | Templates as versioned plan generators, `shared/templates.ts`: `arena@v1` (candidates A, B in a seeded blind order, judge, selection gate `pick`, verifier) and `interrogate@v1` (reviewers R1..Rn with different hypotheses, one reproducer, no fix step). They emit ordinary nodes; new optional fields `PlanNode.role` ("id@vN"), `PlanNode.select` (selection gate), `Plan.template`, `Plan.roles`, `Node.selected`, finding `repro`/`expected`/`actual`/`verdict`, launch `isolation`. Engine: selection gate options are the finished candidates plus Reject; role seats get a brief with their inputs' summaries and findings, candidates under their label only, the verifier only the selected candidate; no follow-up or fork of a candidate before selection; isolated-access seats launch with their own copy key. `admitPlan` (launch only, so old flows replay): operator cap 12, seats ≤ budget, template version, pinned roles, candidates with the same task, inputs and role and no path to each other. `PaseoAdapter` refuses an isolated launch. Tests first: `server/engine/arena.test.ts` (21) plus 1 launch test. 150 of 150; typecheck clean. Live and dry DB copies replay identically with HEAD and new code (2 and 23 flows). |
| 2026-12-14 | Step 5 | item 2 | Capability checks at plan check, in `admitPlan`: a role's `requires` refuses a seat whose provider or host lacks it (isolation on a live host, isolation on a non-isolated profile, pstack on Codex); a role's `pstack` instruction on a provider without pstack is a warning and is left out of the brief. Provider table `PROVIDER_CAPS` is static (shortcut comment). Covered by 4 tests in `arena.test.ts`. 150 of 150. |
| 2026-12-14 | Step 5 | item 3 | UI on fakes. Plan preview: template picker (Research as proposed, Arena `arena@v1`, Interrogate `interrogate@v1`), pinned roles, a Plan check card (launches against the budget and the operator limit, refusals, warnings; Launch disabled on a refusal); a candidate task edit applies to every candidate; removing a candidate drops it from the gate. `client/arena.tsx`: Arena comparison (candidates side by side under blind labels, judge, selection, verification; labels revealed after the pick) and Interrogate view (findings per reviewer with repro, consolidated answer by verdict). Inbox selection card (blind options, Pick, No winner). Graph cards and inspector hide a candidate's profile until the pick, and disable Follow up and Fork. Dry presets per role (candidate, judge, verifier, reviewer, reproducer). Audit finds only `client/web.ts`. 151 of 151; typecheck clean. Plugin reloaded. |
| 2026-12-14 | Step 5 | item 4 | Walkthrough on fakes in the real web client, `tests/plugin-arena-walkthrough.cjs`: 9 of 9 (template, capability refusal with Launch disabled, blind candidates, side-by-side comparison, Inbox pick, separate verifier, interrogate verdicts, narrow screen, no console errors). Results `prototypes/screenshots/step5-results.json`, screenshots `step5-*.png`. B walkthrough 24 of 24 (run twice), C walkthrough 9 of 9. Test servers stopped; dry run kept. |
| 2026-12-14 | Step 5 · fakes | done | Arena and Interrogate on fakes. 152 of 152 tests (128 at the start); typecheck clean; audit finds only `client/web.ts`; plugin reloaded; walkthroughs step 5 9 of 9, B 24 of 24, C 9 of 9; live and dry DB copies replay identically with HEAD and new code (2 and 23 flows). No live session, no commit. The live test needs code for worktree creation and Felipe's approval: see "Step 5 live test". |
| 2026-12-14 | Step 5 · fakes | review fixes | A plan could redefine `candidate@v1` without isolation and pass the check: `admitPlan` now refuses a built-in role changed under its version or one that drops a required capability (test added). The inspector showed a provider-specific cost label for a blind candidate: it shows tokens only. Isolation test now uses an origin with a cwd. Rejection messages no longer claim equal turns (issue 26). Issues 27-28 added. 152 of 152; typecheck clean; step 5 walkthrough 9 of 9 after a plugin reload; test servers stopped; dry run kept. |
| 2026-12-15 | Step 5 | item 1 (decisions 1–3) | Stale confirmed by `stops.test.ts` "a deployed revision you did not authorize is a stale authorization". Blind question: answer reaches only that candidate; Inbox card and Arena column say "Only this candidate gets this answer." (`client/inbox.tsx`, `client/arena.tsx`); issue 26 closed. Winner-only merge in `mergeBasis` (`shared/delivery.ts`). Tests first (3 new in `arena.test.ts`). 155 of 155; typecheck clean. Decision 4 waits for item 2. |
| 2026-12-15 | Step 5 | item 2 + decision 4 | Per-seat worktrees: `PaseoAdapter.seatCopy` (find by key or branch, else `workspaces.create` worktree branch-off with `idempotencyKey` = opKey, background, metadata), agent created in that workspace; `cleanup` command (`schedule.cleanup`, on done or cancel, not for a done flow with a failed step) archives the copies, tolerating already archived; verifier `isolation.from` = picked candidate; `DryAdapter` fakes copies; `hostCaps(dry, copies)` admits isolated seats live only with a git origin (server checks `git rev-parse`). Probe in a scratch repo: archiving a worktree workspace removes the folder and keeps the branch. Tests first: `server/seat-worktree.test.ts` (6, incl. crash between workspace and agent create), 4 in `arena.test.ts`, 1 in `script-launch.test.ts`; 2 refusal tests migrated. 166 of 166; typecheck clean. Runbook "Seat worktrees". Issue 22 closed. |
| 2026-12-15 | Step 5 | item 3 | Walkthroughs on fakes after items 1–2 (plugin reloaded, dry run): B 24 of 24, C 9 of 9, arena 9 of 9. 166 of 166 tests. |
| 2026-12-15 | Step 5 · live | done | Arena `flow-ee2a647c` and Interrogate `flow-72513e6d` live in `/tmp/flows-step5-scratch`, 8 of 8 sessions (Haiku 5, Codex 3). Separate worktrees per seat, identical briefs, blind until the Inbox pick, verifier on the picked commit, winner-only merge, each merge delivered once, origin checkout clean, copies archived at done and branches kept. Results 17 of 17 (`step5-live-results.json`). New issues 29–31 (two blindness gaps, kept branches). 166 of 166 tests; typecheck clean; walkthroughs B 24/24, C 9/9, arena 9/9. Cleanup done; dry run restored; test servers stopped. No commit. |
