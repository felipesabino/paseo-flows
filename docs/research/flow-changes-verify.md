# Flow changes: verification report

Branch: `flows/flow-7192279e/V1-1`, based on I1 (`9c0c3f3`). Date: 2026-12-15.

## Summary

- Typecheck: **pass**. `npm run typecheck` in `plugin/` exits 0.
- Unit tests: **pass**. Vitest: 106/106 suites, 288/288 tests (JSON report at `/tmp/flow-verify-tests.json`, not committed).
- Live run on this build: **not done**. No screenshots, no scratch flow, no live ship step. Reason below.

## Why the live run did not happen

The established method is the browser walkthrough in `docs/progress.md` (Reproduce section): Playwright in `/tmp/pwtest`, test-only servers `tests/wsproxy.cjs` (port 8798) and `tests/spa.py` (port 8799) for the Paseo web bundle, dry run on, then `paseo plugin reload paseo-flows`. Its screenshots go in `prototypes/screenshots/`, not in this folder.

Blockers, none tried yet:

1. The running `paseo-flows` plugin loads from `/Users/felipesabino/.paseo/worktrees/0wg7m823/paseo-flows/plugin`, not from this worktree (`paseo plugin ls paseo-flows`). Running this build needs that source pointed here and a reload. The reload restarts the live plugin, which is running the orchestration that owns this seat.
2. Dry run is OFF (`~/.paseo-flows/dry-run` absent). Turning it on is the safe way to run a scratch flow with no real agents. Turning it off later needs Felipe's approval (see `docs/runbook.md`).
3. Earlier screenshots exist in `docs/screenshots/flow-changes/` (`decision-gate.png`, `rework-button.png`, `start-next-flow.png`, from commits `52a69df` and `c0c0aae`). They show the UI but were not taken on this build and do not cover the done check or ship step.

## Per-change result

| # | Change | Unit evidence | Live result | Screenshot |
|---|---|---|---|---|
| 1 | Ship step (push → PR → merge, cleanup) | `plugin/server/engine/ship.test.ts`: 4/4 pass | **Not verified live** | none |
| 2 | Done check (deliverable, committed artifact, clean tree) | `plugin/server/seat-repo.test.ts`: 3/3 pass | **Not verified live** | none |
| 3 | P-RESUME trace and fix | `docs/research/flow-resume-trace.md` records root cause: P-RESUME is a consequence of the missing ship step (P-MERGE). Delivery was receipted and processed. Change 1 removes it. | **Pass** (trace and root cause recorded). Not re-checked against `flows.db` events. | none (not required) |
| 4 | Rework: fix and recheck seats, offered as button, cap 2 | `plugin/server/engine/rework.test.ts`: 14/14 pass | **Not verified live** | none |
| 5 | End-of-flow decision gate | `plugin/server/decision-handoff.test.ts`: 11/11 pass (shared with 6) | **Not verified live** | none |
| 6 | Next-flow handoff and Start button | `plugin/server/decision-handoff.test.ts`: 11/11 pass (shared with 5) | **Not verified live** | none |

Screenshot folder `docs/screenshots/flow-changes/verify/`: not created, no images.

## What "pass" means here

Pass in the table means the unit tests for that change pass. It does not mean the behaviour was seen in the running app. Tests run in Node with fakes and dry-run stubs.

## Steps to finish the live check (needs Felipe's approval)

1. Turn dry run on: `touch ~/.paseo-flows/dry-run`.
2. Point the `paseo-flows` plugin at this worktree's `plugin/` and reload.
3. Run a scratch flow with: a seat that leaves an uncommitted artifact; a verifier reject; an end-of-flow decision gate; an acceptance report with a next flow-plan.
4. Run the ship step against a scratch bare repo as the remote, never this repo's `main`.
5. Capture screenshots into `docs/screenshots/flow-changes/verify/`.
6. Restore the plugin source and remove the dry-run marker: `rm ~/.paseo-flows/dry-run`, then reload.

## Ship step dry run (change 1), no plugin reload

Ran `.paseo/flows/scripts/open-pr` (the script behind `SHIP_SCRIPT`) with `FLOW_ID=flow-verify`, seat `accept`, base `main`. The remote was a scratch bare repo at `/tmp/ship-verify/remote.git`, cloned to `/tmp/ship-verify/work`. Its `origin` is that bare repo, never this repo's origin. `gh` was a stub at `/tmp/ship-verify/bin/gh`: it keeps PR state in a file (OPEN or MERGED) and never contacts GitHub. The stub is why this is a dry run.

- Run 1: pushed nothing new, created PR #1, saw MERGEABLE and CI SUCCESS, merged, deleted `flows/flow-verify/accept-1` on the scratch remote. Output: `#1 merged. Pull main in the plugin checkout, then reload.` Exit 0. After the run, the scratch remote has only `main`.
- Run 2: same output, exit 0. The script exits early when the PR is already merged.
- Limit: the stub merge does not move `main` on the scratch remote. The result is verified for the script's branch flow and cleanup, not for the merge commit content.

Result for change 1: **pass on a dry-run remote**. Live (real GitHub PR and merge) is not verified.

Changes 2, 4, 5 and 6 are still not verified live. The live check needs your approval to reload the plugin, and no reload was done here.
