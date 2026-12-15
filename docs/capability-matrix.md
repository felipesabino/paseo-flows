# Capability matrix · approved prototypes vs the real plugin

Date: 2026-12-15. Prototypes: `prototypes/accepted/A-navigation.r1.html`, `B-research.r2.html`, `C-operations.r1.html`. Plugin: `plugin/` at this revision.

**Status words.** *Live*: proven in the real plugin with real Claude or Codex sessions (step 3, 4 or 5 live runs). *Simulated*: built in the plugin and proven on fakes only (dry run in the real web client, or engine tests). *Unproven*: built, but no check states the behavior. *Not built*: in the prototype, not in the plugin. No row is staging: no staging system was available (remote job contracts missing). Quoted names are check or test names in the linked file.

**Screenshots** (`prototypes/screenshots/*.png`) are not in git, because they show the private Paseo sidebar. Each walkthrough writes them again when you run it (see Test commands). The results JSON files are committed.

Evidence keys: **B** = [step4-results.json](../prototypes/screenshots/step4-results.json) (24 checks, [plugin-b-walkthrough.cjs](../tests/plugin-b-walkthrough.cjs)), **C** = [step4c-results.json](../prototypes/screenshots/step4c-results.json) (9), **AR** = [step5-results.json](../prototypes/screenshots/step5-results.json) (11), **RC** = [step6-reconnect-results.json](../prototypes/screenshots/step6-reconnect-results.json) (8), **L3** = [step3-live-results.json](../prototypes/screenshots/step3-live-results.json), **L3p** = [step3-live-permission-results.json](../prototypes/screenshots/step3-live-permission-results.json), **L4** = [step4-live-results.json](../prototypes/screenshots/step4-live-results.json), **L5** = [step5-live-results.json](../prototypes/screenshots/step5-live-results.json), **S1** = [step1-capabilities.md](step1-capabilities.md). Test files are in [plugin/server](../plugin/server).

## A · navigation

| Prototype capability | Plugin | Evidence |
|---|---|---|
| Sidebar entry, flow switcher, Inbox count | Live | S1 #2; B "S4-4"; [step4-1440-inbox-count.png](../prototypes/screenshots/step4-1440-inbox-count.png) |
| Graph with arrows, fork and join points | Live | S1 #5; L3; [step3-1440-forked.png](../prototypes/screenshots/step3-1440-forked.png) |
| Graph/list toggle; narrow screen list with Back | Simulated | B "13"; [step3-390-list.png](../prototypes/screenshots/step3-390-list.png); [client/graph-layout.test.ts](../plugin/client/graph-layout.test.ts) |
| Fit, zoom, pan, collapse group, focus branch | Not built | Graph lays out to fit; no zoom or collapse controls |
| Persistent inspector; select vs open conversation | Live | L3 (embedded `AgentChat`, **Open in Paseo**); S1 #27 |
| Return to the same viewport after opening a chat | Unproven | The chat is embedded, so the screen stays; no check measures the viewport |
| Second flow waiting on a lock, "is a model active?" | Simulated | C "C2" (no model slot while waiting) |
| Capacity chip (Models n/m) | Live | B "4"; L3 |
| Keyboard focus, text status without color | Simulated | S1 #6; status labels in [ui.tsx](../plugin/client/ui.tsx) |

## B · parallel research and merge

| Prototype capability | Plugin | Evidence |
|---|---|---|
| Flow from the origin's proposal, no copied text (`/flow`, plan block) | Live | L3; L4 "L1"; L5 "L1" |
| Plan preview: brief, objectives, done predicate, remove/restore seat | Simulated | B "2", "3" |
| Provider, model, profile per seat; profiles versioned | Live | L4 "L0"; L5 "L0"; B "12" |
| Max concurrency; queued seat waits | Live | B "4"; L3 |
| Answer a seat's question from the Inbox, routed to that seat only | Live | B "6", "7"; L3; [engine.test.ts](../plugin/server/engine/engine.test.ts) |
| Reject a stale duplicate reply | Simulated | [engine.test.ts](../plugin/server/engine/engine.test.ts) "concurrent answers: the second reply to the same request is rejected" |
| Origin keeps working while seats run | Live | L3 (separate sessions) |
| Fork with child edge; Follow up keeps the session | Live | L4 "L5"; B "8" |
| Add a constraint mid-run, preview affected branches | Not built | Issue list; README known gaps |
| Merge preview: accept, defer, reject, challenge per finding | Simulated | B "9" (Accept), "11" (Challenge); [engine.test.ts](../plugin/server/engine/engine.test.ts) merges with defer and reject |
| Merge preview: duplicate source and conflicting conclusion flagged | Not built | No dedupe or conflict marker; findings are listed per seat |
| Partial merge while a branch runs | Simulated | B "9" |
| Exact destination and outgoing text | Live | L4 "L4" |
| Changed source revision forces a fresh preview | Simulated | B "10"; [step3-1440-merge-stale.png](../prototypes/screenshots/step3-1440-merge-stale.png) |
| One message in the origin; second merge skips delivered revisions | Live | L3; L4 "L4"; L5 "L5" |
| Citation drill-down | Not built | Findings show source URLs as text |
| Save a reusable preset | Not built | Templates are code ([templates.ts](../plugin/shared/templates.ts)) |
| Permission prompts in Inbox and inspector | Live | L3p; B "5c" |
| Usage and cost per seat, no invented $ | Live | L3p (equals `paseo inspect`); B "5b", "S4-3" |
| Stale client reconnect, no duplicate action | Simulated | RC "R1"–"R6"; S1 #17a (plugin reload mid-turn, live) |

## C · unattended operations

| Prototype capability | Plugin | Evidence |
|---|---|---|
| Template picker | Simulated | AR "S5-1" |
| External wait frees the model slot; checks every 2 min, backoff | Simulated | C "C2"; [pipeline-c.test.ts](../plugin/server/engine/pipeline-c.test.ts) (240 min, 119 checks, 0 launches) |
| Script wait (read-only check) | Live | L4 "L3" |
| Telemetry line: last check, next check, elapsed, lease, submission | Simulated | C "C2", "C4"; [step4c-1440-watch.png](../prototypes/screenshots/step4c-1440-watch.png) |
| Restart mid-wait, no duplicate launch or check | Simulated | [pipeline-c.test.ts](../plugin/server/engine/pipeline-c.test.ts); [engine.test.ts](../plugin/server/engine/engine.test.ts) |
| Lost telemetry shows Unknown, never success | Simulated | C "C5", "C7"; [stops.test.ts](../plugin/server/engine/stops.test.ts) |
| Lock contention, reacquire after restore | Simulated | C "C5", "C6" (remote job simulator) |
| Release gate names environment and digest; stale authorization | Simulated | C "C3"; [stops.test.ts](../plugin/server/engine/stops.test.ts) |
| Failed data check quarantines; Stop the release | Simulated | C "C8" |
| Pause and resume; checks continue while paused | Simulated | [pipeline-c.test.ts](../plugin/server/engine/pipeline-c.test.ts) "monitoring continues while the flow is paused and no model turn is active"; RC "R3", "R6" |
| Cancel monitoring of one wait (flow keeps running) | Not built | Only **Cancel flow**, which stops all monitoring: [pipeline-c.test.ts](../plugin/server/engine/pipeline-c.test.ts) "cancelled, with a check already queued"; B "14" |
| Remote cancellation request | Not built | remote job contract T5 missing ([remote-job-contract.md](remote-job-contract.md)) |
| Sleep / Checkpoint / Keep warm, 30 min heartbeat, budget cap | Not built | Issue 18. Waits never use a model |
| Unknown cache lifetime display | Not built | Issue 18 |
| Persistence across reload | Live | SQLite event log; L3 (plugin reload mid-run); [upgrade.test.ts](../plugin/server/upgrade.test.ts) |
| JSON export and import | Not built | Replaced by `sqlite3 .backup` / `.restore` (README) |
| Arena: frozen inputs, rubric, blind comparison, pick, verifier | Live | L5 "L4"–"L10"; AR "S5-1"–"S5-6" |
| Arena: blind permission cards, judge sees no model | Simulated | AR "S6-1"; [permission-label.test.ts](../plugin/server/permission-label.test.ts); [blind-judge.test.ts](../plugin/server/blind-judge.test.ts) |
| Arena: select individual improvements and integrate | Not built | Issue 24 (no integrate seat) |
| Interrogate: different hypotheses, reproduce on a clean copy, verdict groups | Live | L5 "L12"; AR "S5-7" |
| Edit a profile without changing a running flow | Simulated | B "12" |
| Seat worktrees per isolated seat; cleanup at the end | Live | L5 "L7", "L11"; [seat-worktree.test.ts](../plugin/server/seat-worktree.test.ts) |
| Delete seat branches (confirmed, refuses open copies) | Simulated | AR "S6-2"; [seat-branches.test.ts](../plugin/server/seat-branches.test.ts) (temp git repo) |

## Release checks (step 6)

| Check | Status | Evidence |
|---|---|---|
| Automated tests | Simulated | `cd plugin && npx vitest run`: 188 of 188 |
| Browser checks, real web client | Simulated | B 24/24, C 9/9, AR 11/11, RC 8/8 |
| Native desktop walkthrough | Simulated (dry run), passed 22 of 22 | [native-walkthrough.md](native-walkthrough.md), run by Felipe in the desktop app on 2026-12-15 |
| Upgrade and restore of a DB copy | Simulated on real copies | [upgrade.test.ts](../plugin/server/upgrade.test.ts); review log 2026-12-15 "4a" in [progress.md](progress.md) |
| Graceful unload, owned timers and processes | Simulated | [lifecycle.test.ts](../plugin/server/lifecycle.test.ts); plugin reload |
| Log redaction | Simulated | [log.test.ts](../plugin/server/log.test.ts) |
| Release artifact | Built, not published | `npm pack` → `paseo-flows-0.0.0.tgz` (46 files); extracted package type-checks |
| Install | Live from path; tarball not run | S1 #1 and `paseo plugin ls paseo-flows` (running, source `plugin/`); a tarball install would change `~/.paseo` |
| Rollback | Simulated on a real copy | a936585 code replays the current dry DB copy (46 flows, 777 events) without error; same state as new code minus `branches` ([README-flows.md](README-flows.md#upgrade-and-rollback)) |

## Unresolved risks

1. **Remote job contracts.** All six are missing. Every pipeline row is simulated; no staging run exists.
2. **SDK at startup (R1).** After a daemon restart, waits resume only when a hook or RPC fires.
3. **Judge and git history.** A judge in a shared repo can still run `git log --all`. Only its instruction stops it. Paseo's own approval prompt still shows provider tool names for blind candidates.
4. **Paseo version range.** `>=0.21.3` is declared; only 0.21.3 is tested.
5. **Native desktop app.** Not driven by automation; the walkthrough is manual.
6. **Keep warm** is not built, so long Claude waits lose the prompt cache.
7. **Queued message after interrupt (R2).** Delivery to a busy origin is treated as uncertain and reconciled by hand.
