# Flow end-to-end gaps: verdict

Date: 2026-12-15. Branch: `flows/flow-6a329eaf/C1-1`. Merges A1, A2, A3.

Source reports (all on this branch, copied from `flows/flow-new-model` at 952da48):

| Id | File | Commit | Role |
|---|---|---|---|
| A1 | `docs/research/flow-post-run-work.md` | 19be40e | Post-flow work from 8 origin sessions |
| A2 | `docs/research/flow-spec-vs-engine.md` | 9878031 | Spec vs engine capability audit |
| A3 | `docs/research/flow-prior-art.md` | 4bdccc7 | pstack and Playbooks prior-art map |

---

## 1. Answer

Post-flow work comes from three causes. Counts start from A1 (22 instances, 13 pattern types, 8 origins) and are corrected by Challenge C1 to **20 instances, 11 pattern types, 7 origins**.

- **Improvement (outside the delivery model): 13 instances, 5 patterns.** Merge, deploy, cleanup, open decisions, end-of-flow regression approval.
- **Spec gap (the spec leaves a check undefined): 5 instances, 4 patterns.** Seat `done` is free text and `predicateMet` is self-reported.
- **Implementation gap (the spec or engine promises it, the code fails): 1 instance, 1 pattern.** Resume. Root cause not traced; a missed notice is not proven.
- **Not reproducible in the current engine: 1 instance, 1 pattern.** The origin stall (P-STALL). The engine settles joins on its own, and no origin hold text exists in the plugin code.

Excluded from post-flow totals by Challenge C1: P-MANUAL-GUIDANCE (in-flow rework) and P-DELIVERY-CONFUSION (pre-start routing). See §3.

Most post-flow work is a missing check or a missing final step. Very little comes from engine bugs.

---

## 2. Classification rule

- **Implementation gap:** the spec or engine promises the behaviour and the code does not do it.
- **Spec gap:** inside Flows' goal (deliver a verified artifact), but the spec leaves the check undefined or unchecked.
- **Improvement:** outside the delivery model. Flows delivers a text message to the origin chat and keeps seat branches (`plugin/server/engine/reduce.ts:288`, `plugin/shared/delivery.ts`, `docs/README-flows.md:53`).

A2 labels C9 (loop-back) "specified-not-built", but the Flows spec never promised it. By this rule it is an improvement. A2's C11, C12 and C14 are improvements for the same reason.

---

## 3. Post-flow work: sessions and counts (A1)

Denominator: 8 origins. P-MERGE, P-DEPLOY and P-CLEANUP apply to the 5 plugin-flow origins only. The 3 scratch origins have no GitHub remote.

| Origin id | Kind | Flow / goal | What happened after completion |
|---|---|---|---|
| 3e5efe13 | plugin | flows/flow-6f5528da | Push and PR needed approval; reload needed; resume (cause not proven) |
| 1a1e94ea | plugin | flows/flow-abd70b8b (TimesFM) | Wrong file checked; uncommitted output; open decisions |
| bccb23af | plugin | flows/flow-8d223a3a (feature matrix) | Stale files; post-V1 edit (manual guidance excluded, see below) |
| f2c018b7 | plugin | flows/seat-permissions | Reinstall needed; cleanup; stale files |
| 93abd44e | plugin | flows/continuity | Push and PR; reload; cleanup |
| 6726beca | scratch | flows-step5-scratch (ee2a647c, 72513e6d) | Regression fix unapproved at close |
| 05654ff2 | scratch | flows-step4-scratch | Origin refused to start join |

No origin transcript: flow-99ce328e (branch stub only). Excluded.
c5cdcf11 (flows-live-scratch) is excluded: its wrong-plan update came before any completed run (pre-start routing, C1).


### Pattern counts

| Pattern | Instances (origins) | Class | Section |
|---|---|---|---|
| P-MERGE | 5 (5 of 5 plugin origins) | Improvement | 4 |
| P-DEPLOY | 3 (3 of 5 plugin origins) | Improvement | 4 |
| P-CLEANUP | 3 (3 of 5 plugin origins) | Improvement | 4 |
| P-STALE-FILES | 2 (bccb23af, f2c018b7) | Spec gap | 4 |
| P-WRONG-TARGET | 1 (1a1e94ea) | Spec gap | 4 |
| P-UNCOMMITTED | 1 (1a1e94ea) | Spec gap | 4 |
| P-POST-V1-EDIT | 1 (bccb23af) | Spec gap | 4 |
| P-OPEN-DECISIONS | 1 (1a1e94ea) | Improvement | 4 |
| P-PENDING-REGRESSION | 1 (6726beca) | Improvement | 4 |
| P-RESUME | 1 (3e5efe13) | Implementation gap (cause not traced) | 4 |
| P-STALL | 1 (05654ff2) | Not reproducible in current engine | 4 |

Totals: 20 instances, 11 patterns, 7 origins. Improvement 13, spec gap 5, implementation gap 1, not reproducible 1.

Excluded by Challenge C1 (not proven post-flow): P-MANUAL-GUIDANCE (bccb23af, row 43, found while V1 was still running; in-flow rework) and P-DELIVERY-CONFUSION (c5cdcf11, pre-start routing). The 22 → 20 correction keeps both out of post-flow totals. A1's full timeline may restore P-MANUAL-GUIDANCE if its completion point is shown later (§10).

Quotes for each pattern: A1, section "Quoted Examples per Pattern" (`docs/research/flow-post-run-work.md`).

Scope correction: P-MERGE is 5 of 5 plugin origins. A1's "5/8" means the same thing, and A1's "3/5" and "3/8" headings were inconsistent. Use "of 5 plugin origins" for P-MERGE, P-DEPLOY and P-CLEANUP.

---

## 4. Classification with evidence

### Improvements

**P-MERGE (5).** Delivery stops at a text message. `reduce.ts:288` emits `deliver` to `f.origin.agentId`. The feature comparison says it "opens no PR" (`git show 16982d2:docs/flows-feature-comparison.md`, row N16, line 76). Seat branches stay (`docs/README-flows.md:53`).
*Quote, 6f5528da:* "Pushing it to GitHub and opening the PR need your approval."

**P-DEPLOY (3).** Plugin reload is a host action. No node kind covers it (`plugin/shared/domain.ts:17`, kinds: seat, adapter, gate, join).

**P-CLEANUP (3).** Partly built. `reduce.ts:312` calls `cleanup(f, out)` and archives seat copies once all output is delivered. `reduce.ts:53` does the same on flow done. Branch deletion stays manual (`docs/runbook.md:110`, A2 C18).

**P-OPEN-DECISIONS (1).** The gate exists (`gates.ts:32` `gateOptions`; `schedule.ts:34-35` opens a gate with its task text). No template ends with a decision gate.

**P-PENDING-REGRESSION (1).** Same cause. The flow closed before a gate asked for the fix approval.

### Spec gaps

The engine checks a seat's turn with `ev.outcome === "completed" && ev.artifact && ev.predicateMet` (`reduce.ts:149`). It checks presence, not content. `predicateMet` is self-reported. The artifact is `{uri, digest, rev}` (`plugin/shared/domain.ts:153`). Nothing requires the uri to be committed or to be the file a downstream seat reads.

**P-WRONG-TARGET (1).** V1 checked B3's early file, not L1's output. The brief names no commit or path check (`schedule.ts` `doneLines`, the brief builder).

**P-UNCOMMITTED (1).** L1's proposal was untracked. `reduce.ts:149` accepted the artifact. No clean-tree or commit check exists.

**P-STALE-FILES (2).** No "working tree clean" clause in any done text. Plan `done` is free text (`domain.ts:49`).

**P-POST-V1-EDIT (1).** A required section was removed by V1. No criterion checks that it stays (`domain.ts:20`, free-text `done`).

**Excluded: P-MANUAL-GUIDANCE (1, bccb23af).** Not proven post-flow (C1). The seat's `done` (`domain.ts:20`) was the only check, and a tighter `done` would have caught row 43 (A1, 8d223a3a). It is in-flow rework and is kept as rework evidence in §7.

### Implementation gaps

**P-RESUME (1).** The user suspected a missed merge notice. The timeline does not prove one: a flow update arrived before the user said "resume work" (C1). `reduce.ts:137` and `:311` mark a merge `delivered` from inspection. Retry is capped at `MAX_TRIES = 3` (`plugin/server/engine/runner.ts:29`). **Root cause not traced.** Lost delivery and user re-engagement are not separated yet.

**P-STALL (1). Not reproducible in the current engine.** `schedule.ts:33` settles a join to `done` in the topological pass, with no user gate. That line was added in `f6f6f63` (2026-12-14 22:22 +0100), the same day as the stall (05654ff2). Commit time alone does not order the two. A grep of `plugin/shared`, `plugin/server` and `plugin/client` finds no origin-facing text that tells the origin to hold a join. The hold came from something outside the repo, or from an older build. **Root cause not traced.** Reclassified from implementation gap, since the engine as it stands does not do this.

**Excluded: P-DELIVERY-CONFUSION (1, c5cdcf11).** Not post-flow (C1). A "Flow update · plan r2" arrived before the origin started its plan. Routing uses `f.origin.agentId` (`reduce.ts:288`). **Root cause not traced.** Track it as a pre-start routing issue, not in §7's benefits.

---

## 5. Rework path (checked after the A2 review)

A2 and A3 said a rejected gate has no rework path. Checked against the code:

- A failed seat is not relaunched. `schedule.ts:28` visits only `blocked` nodes.
- A dead step stays `blocked` with a reason (`schedule.ts:30`). It revives when its upstream turns `done`. A dead step is not terminal.
- A failed seat can be re-run with `node.followup` (`reduce.ts:207-216`), if it has a session (`lastAgent`).
- A rejected gate is `failed` (`reduce.ts:199`). `reopenGates` only touches `done` gates (`gates.ts:37`). Re-running upstream does **not** reopen a rejected gate. No event does.
- `schedule.ts:30` says "retry it", but no retry event exists for a gate.

So: failed-seat rework needs no engine change. Rejected-gate rework needs a new event. This is an implementation gap: the text promises a retry the engine lacks.

---

## 6. Prior-art map (A3, with overrides)

Reuse = take as is. Adapt = change the form. Skip = do not take.

| Gap | pstack or Playbooks mechanism (A3) | A3 label | Final label | Note |
|---|---|---|---|---|
| Done check before start | hillclimb stop predicate; feature and bug-fix "done check" | adapt | **adapt** | Agree. Structured `check` field. |
| Prove it works | verify-ship §1, feature step 5 | adapt | **adapt** | Agree. Verifier seat. |
| Rework | hillclimb keep-or-revert | adapt | **adapt, small engine change** | Override: no schema change. `node.followup` covers failed seats; gates need a retry event (§5). |
| Rework | interrogate reproducer on a clean copy | reuse | **reuse** | `templates.ts:92`. |
| Bounded loop-back | Playbooks `goto`, `max_loops` (N5, line 54) | skip | **skip as a new kind** | Agree. Rework node covers the need. Cap at 2 tries. |
| Parallel seats | arena worktrees | reuse | **reuse** | `flows/<id>/<step>` branches. |
| Parallel seats | swarm fan-out | adapt | **defer** | A UI convenience. No ranked change depends on it. |
| PR | opening-a-pr | adapt | **adapt** | Adapter script behind a gate. |
| Ship | shipping playbook | adapt | **adapt** | One PR at a time. |
| CI and deploy waits | script steps | reuse | **reuse** | Already the adapter path. |
| Validation | arena pick gate | reuse | **reuse** | Gate with `select`. |
| Validation | interrogate findings | reuse | **reuse** | Merge preview. |
| Validation | native walkthrough | skip | **adapt** | Override. Use a gate whose task text links `docs/native-walkthrough.md`. A2 C14 is an improvement. |
| Config | setup-pstack | not mapped | **skip** | Model routing only. |

A3's citation `domain.ts:66` is wrong. Line 66 is a profile string. The seat-only rule is at `reduce.ts:65-66`, and the kind enum is at `domain.ts:17`.

---

## 7. Ranked changes

Metric: post-flow instances the change removes, counted within the change's own scope (including the branch cleanup its adapter performs under D4). A pattern can appear in two rows. Hours are estimates.

| Rank | Change | Instances removed (origins) | Files | Reuses (A3) | Effort |
|---|---|---|---|---|---|
| 1 | **PR and merge node.** Gate (approve merge), then adapter `open-pr`, then post-merge adapter (branch cleanup; reload stays manual per D4). | 8 (5): MERGE 5 + CLEANUP 3 | `plugin/shared/templates.ts` (new `ship` template); `.paseo/flows/scripts/open-pr` (`SCRIPTS_DIR`, `domain.ts:7`); `domain.ts:9-10,26` (`ScriptRefSchema`, adapter); tests in `plugin/server/engine/` | opening-a-pr; shipping | 7 h (3 h script, 2 h template, 2 h tests) |
| 2 | **Done-qualification.** Planner must name a deliverable and a check per seat. Artifact must be committed. Clean tree required before done. Conditional on the check text being specific (C1). | 5 (3): WRONG-TARGET, UNCOMMITTED, STALE-FILES ×2, POST-V1-EDIT | `plugin/shared/domain.ts:20,49` (add optional `check`); `plugin/server/engine/plan.ts:7` (warn on missing check); `plugin/server/engine/reduce.ts:149` (artifact committed); `plugin/shared/templates.ts` (planner text) | hillclimb stop predicate; verify-ship | 9 h (3 h planner text, 6 h engine + tests) |
| 3 | **Delivery reliability.** Trace first, then fix. | 1 (1): RESUME only. Cause not traced; no benefit claimed until traced (C1) | `reduce.ts:137,311`; `runner.ts:29,113`; `plugin/shared/delivery.ts` | none | 3 h trace. Fix not estimated until traced. |
| 4 | **Rework fix-and-recheck, re-specced (see below).** Auto-added pair of seats after a verifier's negative finding or a gate REJECT. | 1 (1): POST-V1-EDIT. Overlaps change 2. The pending regression is a user approval, so it goes to change 5 (C1) | `plugin/shared/domain.ts:155-166` (`Finding`, add a reject signal for verifier seats); `reduce.ts:57-75` (seat addition, already exists); `reduce.ts` (new `node.retry` case for gates); `templates.ts` (`fix-and-recheck` pair) | interrogate reproducer; hillclimb keep-or-revert | 9 h (2 h reject signal, 4 h pair action and button, 3 h gate retry). Depends on change 2's `check` field |
| 5 | **Decision and validation gate.** End-of-flow gate with `select` options. Native walkthrough as gate task text. No new node kind. | 2 (2): OPEN-DECISIONS, PENDING-REGRESSION. PENDING-REGRESSION overlaps change 4 | `plugin/shared/templates.ts`; gate task text via `schedule.ts:35` | arena pick gate; verify-ship | 3 h (2 h template, 1 h walkthrough text) |

Total firm estimate for changes 1, 2, 4 and 5: 28 h. Change 3 adds 3 h investigation before a fix estimate. Row counts overlap, so they do not partition the 20 post-flow instances. P-STALL (1) has no row.

**Rework trigger (re-specced).** Three rework-relevant examples in A1 all had a reviewer seat finish `done` with findings: V1 had row 43 wrong (in-flow, not counted post-flow), V1 dropped a section, and repro found the sumFirst NaN. None had a rejected gate or a failed seat. So a `node.retry` on failed gates alone would have fired in zero of the three. The sumFirst case still needs the user's approval, which change 5 covers, not this pair. The trigger is:

1. A verifier's negative verdict: `predicateMet: false`, or a finding that rejects the work. Today `Finding.verdict` (`domain.ts:163-164`) exists only on reproducer seats. A generic verifier has no machine-readable reject, so change 4 depends on change 2's `check` field.
2. Or a gate REJECT (existing path, `reduce.ts:199`).

The action is an auto-added pair: a fix seat (`forkOf` the author, task = the verifier's findings), then a recheck seat (`forkOf` the verifier, `needs: [fix]`). Seats can already be added at runtime (`reduce.ts:57-75`). The new work is the action that emits the pair, the reject signal, and the gate-retry event in §5.

---

## 8. Open decisions

Each has a recommendation. Accept all with "all recs".

| # | Decision | Recommendation | Why |
|---|---|---|---|
| D1 | Open the PR automatically, or only after a human merge gate? | **Automatic push, PR and merge; no human gate (Felipe's override, 2026-12-15).** | Every plugin origin asked for approval before push (5 of 5). |
| D2 | Rework: automatic fix-and-recheck, or a button the user presses? | **Button, offered after a verifier's negative finding or a gate REJECT. Cap 2 rounds.** | Matches `max_loops: 2` in the Playbooks example (N5). Keeps the human in the loop. Automatic rework is a later change. |
| D3 | Done as text, or structured `{deliverable, check}`? | **Add an optional `check` field. Keep the text for display.** Do not lint text. | Structure gives the engine something to test. Text lint is brittle. |
| D4 | Branch cleanup and plugin reload: inside the flow, or outside? | **Branch cleanup inside the PR adapter. Reload stays manual, with a checklist line.** | Reload depends on the host (3 of 5 origins). Cleanup is scriptable. |
| D5 | Fix delivery now, or trace first? | **Trace first (3 h).** | Root cause is not traced for P-RESUME (§4). P-DELIVERY-CONFUSION is out of scope (C1). |
| D6 | Validation as a new node kind, or a gate? | **Gate with task text.** No new kind. | A new kind is more work than the gate covers. |

---

## 9. Corrections to A1, A2, A3

Each correction was checked against the code or the git commit.

| Source | Error | Fix |
|---|---|---|
| A1 | Headings "5/5" and "3/5" vs table "5/8" and "3/8" | Use "of 5 plugin origins" (§3). |
| A1 | Excludes flows 72513e6d and ee2a647c, but the sessions table counts origin 6726beca, which owns both | Count by origin. Both flows sit under 6726beca. |
| A1 | Note says PRs #9 and #10 were not analysed | PR #9 merged as `f1ff6de`. Note still applies to #10. |
| A2 | `capability-matrix.md:71` | Line 72 (`docs/capability-matrix.md:72`). |
| A2 | `flows-feature-comparison.md` "row 1, 3, 4" | The file is at `16982d2`, not in the working tree. Rows are N5 (line 54), N16 (line 76), N24 (line 92). |
| A2 | `reduce.ts:27` for `checkPlan` | Call is at `reduce.ts:26`, the guard at `:27`. |
| A3 | `domain.ts:66` | Use `reduce.ts:65-66` and `domain.ts:17`. |
| A3 | Skip for native walkthrough | Override to adapt (§6). |
| A3 | Keep-or-revert needs a schema change | Override: no schema change (§5). |
| A2 and A3 | Rework after rejection is only a rejected-gate case | Wrong for the A1 evidence. Three of three rework instances came from verifier findings (§7, rank 4). |
| A2 | C9 loop-back "specified-not-built" | Improvement, not spec-promised (§2). |

---

## 10. Not verified

- Root causes for P-RESUME and P-STALL are not traced (§4). P-STALL is not reproducible in the current engine, and its origin-side hold text is not in this repo.
- P-MANUAL-GUIDANCE post-flow status is open. A1's full timeline must show its completion point; until then it is excluded (§3).
- The source reports A1, A2 and A3 are on this branch (`flows/flow-6a329eaf/C1-1`), copied from `flows/flow-new-model` at 952da48. The engine line checks in the Challenge used `952da48`.
- The origin chat's instructions may live outside `plugin/`. This check covered `plugin/shared`, `plugin/server` and `plugin/client` only.
- P-DEPLOY and P-CLEANUP counts come from A1's transcripts only. No code path was run.
- Effort estimates are judgement, not measured.
- Whether `node.followup` is exposed in the client UI for failed seats was not checked.

---

## Challenger review

The challenger review is the section "Challenge (C1)" below.

## Acceptance

Self-check by the step agent against the plan's done items. An independent acceptance seat still needs to confirm this table.

| Done item | Status | Evidence |
|---|---|---|
| Session catalog (8 origins, sessions and transcripts) | **Complete** | `docs/research/flow-post-run-work.md:9-27` (Sessions Analysed table, 8 rows, flow-99ce328e excluded) |
| Spec-vs-engine classification with file:line | **Complete** | `docs/research/flow-spec-vs-engine.md:57-80` (capability table C1–C18). 15 engine refs spot-checked at 952da48 in this step, all resolve. |
| Prior-art map (pstack and Playbooks) | **Complete** | `docs/research/flow-prior-art.md:40-96` (gap-by-feature table). Overrides in §6 of this file. |
| Ranked proposal with effort estimates | **Complete** | §7 of this file (5 ranked changes, hours per change). Estimates are judgement (§10). |
| Challenge results | **Complete** | §"Challenge (C1)" of this file, with resolution note above. |

**Verdict (3 lines):**
1. Most post-flow work is a missing final step or a missing check. Engine bugs cause little of it.
2. Final counts: 20 instances, 11 patterns, 7 origins. 13 are improvements, 5 are spec gaps, 1 is an implementation gap (untraced), 1 is not reproducible.
3. Build first: a PR and merge node (change 1, 7 h) and a done-check field (change 2, 9 h). Trace resume before any fix.

**Open decisions (recommendation for each; accept all with "all recs"):**
- D1: Automatic push, PR and merge; no human gate (Felipe's override, 2026-12-15).
- D2: Rework is a button after a verifier's negative finding or a gate REJECT, capped at 2 rounds. Rec: button, not automatic.
- D3: Add an optional structured `check` field and keep the text. Rec: add field, do not lint text.
- D4: Branch cleanup inside the PR adapter; reload stays manual. Rec: as stated.
- D5: Trace resume before fixing. Rec: trace first (3 h).
- D6: Validation as a gate with task text, not a new node kind. Rec: gate.

## Challenge (C1)

Challenge run on the C1 branch against Paseo origin activity transcripts and the engine snapshot at `952da48`. The three sessions below were sampled from the eight origins (3e5efe13, 1a1e94ea and c5cdcf11). “Confirmed” means the event and its timing/count are supported by the raw origin timeline; a curated timeline excerpt is weaker than a full exported transcript and is noted where relevant.

### Transcript sample

| Check | Verdict | Evidence and correction |
|---|---|---|
| 3e5efe13 / 6f5528da: PR work occurred after the flow finished; instance count is 1 for this origin | **Confirmed** | `mcp__paseo__get_agent_activity(3e5efe13)` timeline records V1's `flow_report` and the origin's all-seats-finished status before the origin says “Pushing it to GitHub and opening the PR need your approval.” Later user approval, PR #8, merge, reload and cleanup follow. This is one origin-level P-MERGE instance, not one instance per subsequent push/PR/merge action. |
| 1a1e94ea / abd70b8b: four open decisions were surfaced after completion; count is 1 origin and 4 decisions | **Confirmed** | `mcp__paseo__get_agent_activity(1a1e94ea)` records the V1 r1 report and all five seats reported, then the origin renders D1–D4 and describes them as unverified/unresolved. The event is one P-OPEN-DECISIONS instance; the four choices are not four pattern instances. Separately, the later timeline shows the V1 artifact check was not done against L1's committed output, supporting the wrong-target and uncommitted examples. |
| c5cdcf11 / flows-live-scratch: wrong-plan update was post-flow work; count is 1 post-flow instance | **Refuted** | `mcp__paseo__get_agent_activity(c5cdcf11)` has 10 entries: the origin proposed a plan but did not start it, then received “Flow update · plan r2” for work it had no record of. There is no completion report preceding the update. The delivery-confusion event happened, but it is pre-flow/plan-proposal confusion, not post-flow work. Remove this one from the post-flow denominator and from implementation-gap post-flow counts. |

**Corrected totals:** 21 post-flow instances across 12 patterns and 7 origins: 13 improvements, 6 spec gaps, 1 implementation gap and 1 not reproducible in the current engine. Remove P-DELIVERY-CONFUSION (1) from the post-flow pattern table and classification totals; retain it as an out-of-scope pre-start routing incident in this Challenge. P-RESUME remains the sole counted implementation-gap instance. These are counts of origin-level patterns, not individual messages or actions.

**Resolution (C1 totals):** the final totals are **20 instances, 11 patterns, 7 origins**: 13 improvements, 5 spec gaps, 1 implementation gap and 1 not reproducible in the current engine. The 21 and 12 above are superseded. The one-instance removal is P-DELIVERY-CONFUSION. The further P-MANUAL-GUIDANCE exclusion is open (§10). See §1 and §3.

### Engine citation spot-check

Five references were sampled from the report's cited engine file:line claims. Each was reopened from the C1 checkout's source snapshot (`git show 952da48:<path>`) and its line range read with line numbers.

| Check | Verdict | What the source says |
|---|---|---|
| `plugin/server/engine/reduce.ts:149` supports the claim that completion checks artifact presence and self-reported `predicateMet` | **Confirmed** | The branch sets result done only when `outcome === "completed"`, `artifact` exists and `predicateMet` is true; it copies the artifact and revision. It does not inspect artifact contents or commit status. |
| `plugin/server/engine/gates.ts:37` means rejected gates cannot be reopened by `reopenGates` | **Confirmed** | The loop skips any gate whose status is not `done`; line 37 explicitly filters for done gates with approval. Rejected/failed gates are not reopened by this function. |
| `plugin/server/engine/schedule.ts:28-30` means blocked dead steps remain blocked and report a retry option | **Confirmed** | Scheduler visits blocked nodes only; when dependencies are dead it sets the reason text and continues without changing status. |
| `plugin/server/engine/reduce.ts:207-216` allows follow-up of a seat that has a session | **Confirmed** | `node.followup` rejects unknown nodes and those without `lastAgent`, queues the text, sets ready, and returns a done flow to running. Caveat retained: this source does not prove the client exposes the action for every failed seat. |
| `plugin/shared/domain.ts:155-166` says `Finding.verdict` is only a confirmed/unconfirmed/dismissed reproducer verdict, not a generic verifier rejection | **Confirmed** | Schema includes optional verdict with that exact reproducer comment; no generic reject field is present in this range. |

These checks confirm the sampled citations' meaning. They do not validate every line reference in the whole report.

### Prevention test for ranked changes

| Proposal | Verdict | Would it have prevented cited examples? |
|---|---|---|
| 1. PR and merge node | **Confirmed, with scope correction** | A gated PR workflow would have placed push/PR/merge work in-flow for 3e5efe13 and the other four applicable plugin origins. A post-merge cleanup adapter could cover the three counted cleanup examples. It does not prevent plugin reload/reinstall; D4 correctly leaves reload manual. The approval gate still requires the user action observed in the transcript. |
| 2. Done-qualification | **Partly confirmed** | Naming the exact artifact and commit plus an artifact/clean-tree check would have caught 1a1e94ea's wrong target and uncommitted L1 output. A required-content criterion could have caught stale files, V1's dropped section and row 43 only if the criterion actually named those contents and V1 checked the intended revision. A generic `{deliverable, check}` field alone does not guarantee those checks or clean the origin tree. Keep the 6-instance potential, but treat it as conditional, not automatic prevention. |
| 3. Delivery reliability | **Refuted for the claimed 3 post-flow instances; investigation remains warranted** | The 3e5efe13 “resume” timeline includes a received flow update before the user says “resume work”; the event does not establish a lost notification. c5cdcf11 is a pre-start wrong-session delivery, not post-flow. Only one report instance is actually counted as P-RESUME and even there the root cause remains untraced. Trace before estimating a fix; do not claim this removes 3 post-flow instances. |
| 4. Rework fix-and-recheck pair | **Partly confirmed** | A negative-verdict driven fix/recheck could address the row-43 correction and post-V1 edit only if these are represented as a machine-readable verifier rejection and the flow remains able to add work. It would not address the pending regression approval by itself: that is an unresolved user decision and needs a decision/approval gate. The source evidence says the three cases were verifier findings or pending approval, not rejected gates; `node.retry` on failed gates alone prevents none. The 3-instance scope overlaps other proposals and should not be presented as guaranteed removal. |
| 5. Decision and validation gate | **Partly confirmed** | A final gate would surface the four TimesFM decisions and keep the regression approval visible before closure, covering the two cited origins. A gate alone does not verify that all required proposal content survived V1 or make the verifier rework it; pair with explicit acceptance criteria or a fix/recheck action for that. |

### Patterns and method the report missed

| Check | Verdict | Correction |
|---|---|---|
| P-DELIVERY-CONFUSION is a post-flow implementation gap | **Refuted** | It is a real routing/session-boundary problem, but the sampled origin never started its plan. Track it in a separate pre-start routing category if the report's scope expands; do not include it in post-flow totals or ranked post-flow benefits. |
| “Post-flow” is being used consistently for post-seat and post-flow events | **Refuted** | The report's unit is origin flow completion, but some cited manual guidance follows a seat completion while another planned verification/review may still be pending. Label those as post-seat/in-flow rework unless the origin timeline establishes the final completion point first. For P-MANUAL-GUIDANCE, evidence that V1 was still running means the example is not proven post-flow. This can reduce the post-flow count further; source A1's complete timeline should be reconciled before calling 21 final. |
| P-RESUME proves notification loss | **Refuted** | In 3e5efe13, activity shows a flow update was received, then the user later said “resume work.” The user's suspicion that a merge notification might not have arrived is not proof of a missed Flows delivery. Keep root cause explicitly unknown and separate user re-engagement from delivery failure. |
| Counts use distinct origins, not event/action counts | **Confirmed** | For sampled cases, four decisions are one origin-pattern instance, and the multiple PR actions in 3e5efe13 are one P-MERGE instance. The report's “instances (origins)” convention is appropriate if applied consistently. |

**Challenge disposition:** the five engine references checked are confirmed. Two of three randomly sampled origin examples are confirmed as post-flow in their stated count units; the third is refuted as post-flow. The aggregate needs the one-instance correction above, and may need a second correction for P-MANUAL-GUIDANCE after reviewing the complete A1 timeline against the defined completion boundary. Ranked proposals 2, 4 and 5 are conditional: their benefit depends on explicit criteria, a machine-readable reject signal and distinguishing user approval from verifier rework.

**Verdict resolution (applied in §1, §3, §7):** the report keeps C1's 21 as the challenger count. The report also excludes P-MANUAL-GUIDANCE as not proven post-flow, giving 20 instances across 11 patterns and 7 origins. The exclusion stays open until A1's full timeline is checked (§10).
