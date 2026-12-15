# Post-Run Work in Paseo Flows Sessions

Mined 2026-12-15. Sources: origin-agent activity from `mcp__paseo__get_agent_activity`, Claude Code transcripts in `~/.claude/projects/`, and `git log --all`.

**Unit of analysis:** the origin chat (the chat that holds the `flow-plan`). Completion = last seat's `flow_report(done)` delivered to the origin. Post-flow = every origin message and action after that point.

---

## Sessions Analysed

| Origin ID | Date | Branch / goal | Last seat | Origin transcript? |
|---|---|---|---|---|
| 3e5efe13 | 2026-12-15 | flows/flow-6f5528da · Flows graph: top-down layout, compact cards | V1 (via D1 delivery) | Yes (Paseo agent activity) |
| 1a1e94ea | 2026-12-15 | flows/flow-abd70b8b · TimesFM research + Tesselo proposal | V1 | Yes (Paseo + CC transcript) |
| bccb23af | 2026-12-15 | flows/flow-8d223a3a · Feature matrix: poteto-mode vs Playbooks vs Flows | V1 | Yes (Paseo agent activity) |
| f2c018b7 | 2026-12-15 | flows/seat-permissions + profiles + step-done + f338cff9-build | All seats | Yes (Paseo agent activity) |
| 93abd44e | 2026-12-15 | flows/continuity · Work-after-join, seat worktree lifecycle | All seats | Yes (Paseo agent activity) |
| 6726beca | 2026-12-15 | flows/flow-ee2a647c (fix sumFirst) → flows/flow-72513e6d (review fix) · Two sequential flows in scratch repo | repro r1 (reviewer) | Yes (Paseo agent activity) |
| 05654ff2 | 2026-12-14 | flows-step4-scratch · Summarize facts.txt in two halves (B1 + B2 + join) | B2 r1 — join never started | Yes (Paseo agent activity) |
| c5cdcf11 | 2026-12-14 | flows-live-scratch · Summarize files in /tmp/flows-live-scratch (S1, S2, S3, join) | S3a r1 | Yes (Paseo agent activity) |

**Origins with no transcript:** flow-99ce328e (branch stub only); no agent record found. Excluded.

**Total origins analysed:** 8. Total seat sessions in the same flows: 15+ (tracked separately; see In-Flow Rework section).

---

## Post-Flow Pattern Table

| # | Pattern | Count (origins) | Could flow-level done catch it? |
|---|---|---|---|
| P-MERGE | PR not auto-opened; push + PR + merge needed explicit user approval | 5/8 (all 5 plugin flows) | No — needs a PR step in the plan; Flows avoids auto-push by design |
| P-DEPLOY | Plugin reload or reinstall required after merge | 3/8 (6f5528da, seat-permissions, continuity) | No — environment-specific; no criterion can verify a live reload |
| P-CLEANUP | Worktree / branch / workspace cleanup required manually | 3/8 (6f5528da, seat-permissions, continuity) | Partial — Flows could auto-archive merged worktrees |
| P-WRONG-TARGET | Verifier checked wrong file version (earlier branch commit, not L1's output) | 1/8 (abd70b8b) | Yes — specify exact path and commit in V1 task |
| P-UNCOMMITTED | Seat produced output that was never committed; lost on branch cleanup | 1/8 (abd70b8b, L1 seat) | Yes — require "work committed on seat branch before V1 starts" |
| P-OPEN-DECISIONS | Flow ended with explicit decisions unresolved for the user | 1/8 (abd70b8b) | Partial — decisions are intentional; could be surfaced as a final seat |
| P-MANUAL-GUIDANCE | User had to send corrective findings to a seat after it finished | 1/8 (8d223a3a) | Partial — tighter V1 brief would have caught the row-43 error |
| P-POST-V1-EDIT | Content change requested after V1 sign-off | 1/8 (8d223a3a) | Partial — ranked gaps section was L1's task; a re-check gate would catch it |
| P-STALE-FILES | Untracked or stale files in origin / seat worktrees after completion | 2/8 (8d223a3a, seat-permissions) | Yes — require "working tree clean in origin" before done |
| P-RESUME | User had to re-engage because flow's merge notification never arrived | 1/8 (6f5528da) | No — reliability issue in Flows delivery mechanism |
| P-STALL | Origin refused to start the join without explicit user request; flow halted mid-plan | 1/8 (flows-step4) | Yes — a join is a flow step, not user-gated; remove the "I will not start join unless you ask" behaviour |
| P-DELIVERY-CONFUSION | A flow update arrived from the wrong session; origin could not match it to its own plan | 1/8 (flows-live) | No — routing issue in the Flows engine; the done criterion cannot fix it |
| P-PENDING-REGRESSION | Flow found a regression and surfaced it, but ended before the user approved the fix | 1/8 (6726beca / 72513e6d) | Partial — a decision seat at the end would collect the regression fix approval before done |

---

## Quoted Examples per Pattern

### P-MERGE — PR not auto-opened (5/5 flows)

**6f5528da** (3e5efe13). After D1 delivered its report:
> (Origin): "The branch isn't merged yet. Pushing it to GitHub and opening the PR need your approval."
> (User): "Approved: push flows/flow-6f5528da/D1-1, open the PR and merge it."

**continuity** (93abd44e). After all seats done:
> (User): "Push flows/continuity and open a PR"
> (User): "merge" / "merged*"

**seat-permissions** (f2c018b7). After PR #3 rebase:
> (User): "merged"

**8d223a3a** (bccb23af), **abd70b8b** (1a1e94ea): same pattern — PR creation happened only after explicit user approval or by the poteto-mode dev session separately.

### P-DEPLOY — Plugin reload after merge (3/5 flows)

**6f5528da** (3e5efe13):
> "I pulled `/Users/felipesabino/.paseo/worktrees/0wg7m823/paseo-flows` to 98eb4ea and reloaded the `paseo-flows` plugin. Its status is 'running' with no error."

**seat-permissions** (f2c018b7):
> "The install command does not replace a configured plugin. I am checking the available commands for a safe way to change the source."
> Then: `paseo plugin remove paseo-flows && paseo plugin install <path>` — full reinstall required, not just reload.

**continuity** (93abd44e):
> `paseo plugin reload paseo-flows` after `git pull --ff-only` on main.

### P-CLEANUP — Worktree / branch cleanup (3/5 flows)

**seat-permissions** (f2c018b7):
> (User): "cleanup: all"
> Origin removed 3 worktrees, 6+ branches, `/tmp/flows-render`. Skipped `tough-bat` (this chat's workspace).

**6f5528da** (3e5efe13):
> "Optional cleanup: `/tmp/flows-render/` and `/tmp/d1-live/` are safe to delete."

**8d223a3a** (bccb23af):
> (User): "delete the stale untracked copy in money-beaver"
> Origin deleted the untracked file, confirming the worktree was clean.

### P-WRONG-TARGET — Verifier checked wrong file (1 flow)

**abd70b8b** (1a1e94ea). V1 reported done. Origin noticed:
> "V1 checked the wrong draft. It checked B3's early proposal (commit 3b961179), not the proposal L1 wrote."
> (User): "Show me L1's four decisions now, unverified."
> Origin dug through git refs and found L1's proposal was **untracked** (never committed).

### P-UNCOMMITTED — Seat output not committed (1 flow)

**abd70b8b** (1a1e94ea). Origin discovered after V1:
> "L1's proposal is not committed. It sits untracked in this worktree. Only the B3 and V1 seats have branches."
> "V1's 12 fixes are not in L1's file. They are in commit 8bdacfa5 on another branch, so the two files disagree."

### P-OPEN-DECISIONS — Unresolved decisions at end (1 flow)

**abd70b8b** (1a1e94ea). After V1 mismatch resolved:
> (Origin rendered a form with 4 decisions): D1 (which series to spike), D2 (approve weights download), D3 (which product shows forecasts), D4 (feature-key tier)
> These were surfaced unverified and unresolved when the flow ended.

### P-MANUAL-GUIDANCE — User sent corrective findings to finished seat (1 flow)

**8d223a3a** (bccb23af). Origin found row 43 wrong after V1 finished:
> (User): "Pass these 3 findings to V1: fix row 43 and gap #5 (Flows has checkPlan in plugin/server/engine/plan.ts:6-31), reconcile the playbooks commit (9763498 vs ab1dff1), and read the code for every Flows 'No' in the gaps list."
> Origin sent a `mcp__paseo__send_agent_prompt` to the running V1.

### P-POST-V1-EDIT — Content change after V1 (1 flow)

**8d223a3a** (bccb23af). After V1 finished its second pass:
> (User): "Keep the committed copy on the flow branch. Re-add the ranked 'Flows lacks' section without the validator gap, then delete the stale untracked copy in money-beaver."
> Origin re-added the ranked section and committed it on the V1 branch.

### P-STALL — Origin held at join waiting for user (1 flow)

**flows-step4-scratch** (05654ff2). After B1 and B2 reported:
> (Origin): "I will not start `join` unless you ask."

The join is a flow step defined in the plan. The origin treated it as user-gated, halting the flow mid-execution. No further activity recorded for this session.

### P-DELIVERY-CONFUSION — Flow update arrived from wrong session (1 flow)

**flows-live-scratch** (c5cdcf11). After S3a r1 delivered:
> (Origin received): "Flow update · plan r2\nIncluded: S1 r2, S2 r2, S3 r1, S3a r1."
> (Origin): "Nothing from this update matches work I started. My last reply only proposed a plan (S1, S2, S3, join) and did not run it. The update cites S3a and plan r2, and I have no record of either."

The plan r2 update came from a different session. The origin could not proceed and asked for the summaries manually.

### P-PENDING-REGRESSION — Flow surfaced regression but ended before fix approved (1 flow)

**flows-step5-scratch** (6726beca), second flow (72513e6d). After repro r1 confirmed the regression:
> (Origin): "Regression: `sumFirst([1,2,3], 4)` now returns NaN. The old code returned 6. Recommendation: a follow-up commit that clamps `n` to `list.length`, for example `Math.min(n, list.length)`. This is a second change to `sum.js`, so it needs your OK."

No user response in the activity record. The regression fix approval was pending when the session closed.

### P-RESUME — User re-engaged because merge notification never arrived (1 flow)

**6f5528da** (3e5efe13). After D1 delivered:
> (User): "resume work"
> (Origin): "Maybe the merge request never arrived, or he pressed the button himself. I'll check whether main has the commits and look at the flow state in the flows directory."
> Origin found D1 branch uncommitted on remote, ran tests, then asked for push approval.

---

## "Could flow-level done have caught it?" Analysis

| Pattern | Verdict | Rationale |
|---|---|---|
| P-MERGE | **No** | Flows avoids auto-push by design. A PR seat in the plan is the fix |
| P-DEPLOY | **No** | Environment-specific post-merge step; no done criterion can verify a live reload in the current plugin architecture |
| P-CLEANUP | **Partial** | Flows could auto-archive merged seat worktrees. Stale files in origin are catchable: add "origin working tree clean" to flow done |
| P-WRONG-TARGET | **Yes** | Add to V1 task: "read L1's output at `.scratch/timesfm/proposal.md` on branch `flows/flow-*/L1-1`, not any earlier commit" |
| P-UNCOMMITTED | **Yes** | Add to L1 task done-when: "proposal.md committed on this seat's branch before V1 starts" |
| P-OPEN-DECISIONS | **Partial** | Decisions are intentional; a final acceptance seat can surface them in a form before the flow ends |
| P-MANUAL-GUIDANCE | **Partial** | A tighter V1 brief ("check each Flows 'No' cell against `plugin/server/engine/`") would have caught row 43 without user intervention |
| P-POST-V1-EDIT | **Partial** | The ranked section was in L1's original doc and V1's restructure removed it. A "ranked gaps section present" criterion for V1 would catch this |
| P-STALE-FILES | **Yes** | Add to flow done: "origin working tree clean (no untracked files in task areas)" |
| P-RESUME | **No** | Delivery reliability issue. The done criterion cannot fix a notification that never arrived |
| P-STALL | **Yes** | The join is defined in the plan; the engine should start it automatically. Remove the origin's self-imposed "wait for user" gate |
| P-DELIVERY-CONFUSION | **No** | Routing issue in the Flows engine. No done criterion can fix a misdelivered update |
| P-PENDING-REGRESSION | **Partial** | A final decision seat can surface the regression fix approval inside the flow, before done |

---

## In-Flow Rework (before completion — stop hook)

These are NOT post-flow patterns; they represent the stop hook doing its job. Included here for reference since they affect the seat transcripts.

The stop hook fired in 10 of 12 seat sessions. Sub-patterns:
- Comparison or check not completed (2 sessions)
- Tests not rerun after final edit (1 session)
- Reviewer finding left unaddressed (1 session)
- Task constraint violated (committed when told not to) (1 session)
- Document cites wrong reference (2 sessions)
- Audit missing required detail (1 session)
- Stop hook false positive (1 session)

9/10 of these could be caught by a tighter `done-when` per seat. They are spec-level gaps in seat briefs, not flow-level gaps.

---

## Notes on Methodology

- **Completion point:** last seat's `flow_report(status:"done")` delivered to the origin chat, as recorded in Paseo agent activity.
- **Post-completion:** all origin messages and agent actions after that point, within the same session.
- **Paseo agent activity** was the primary source for origins; it covers all events including tool calls and user messages.
- **Claude Code transcripts** (`.jsonl` files) provided seat-level detail but not origin-level detail for most flows.
- **flows/flow-72513e6d** and **flows/flow-ee2a647c** (23hr6vbo worktree): Paseo MCP returned no agents for that cwd, and no origin transcript was found. Only seat transcripts exist. These flows are excluded from the origin analysis.
- **P-MERGE count of 5/8:** the 3 scratch sessions (6726beca, 05654ff2, c5cdcf11) used scratch repos with no GitHub remotes, so P-MERGE was not applicable. Every flow that targeted the main paseo-flows repo (5 flows) required manual push + PR + merge.
- **PR count:** 9 merged PRs in git log; flows account for PRs #3, #5, #7, #8 directly. PRs #4 and #6 were also flow-related (step-done, designer-profile). None were auto-opened by a Flows seat.
- **Scratch sessions (6726beca, 05654ff2, c5cdcf11):** used test repos in /tmp. Post-flow patterns differ from plugin flows: no PR/deploy steps, but P-STALL, P-DELIVERY-CONFUSION and P-PENDING-REGRESSION each appeared once. These are development/test flows, not production use, but they reveal engine and planner behaviour gaps.
