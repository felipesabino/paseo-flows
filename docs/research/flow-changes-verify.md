# Flow changes: verification report

Branch: `flows/flow-7192279e/V1-1`, based on I1 (`9c0c3f3`). Date: 2026-12-15.

## Summary

- Typecheck: **pass**. `npm run typecheck` in `plugin/` exits 0.
- Unit tests: **pass**. Vitest: 106/106 suites, 288/288 tests (JSON report at `/tmp/flow-verify-tests.json`, not committed).
- Live run on this build: **not done**. No screenshots, no scratch flow, no live ship step. Reason below.

## Why the live run did not happen

1. The running `paseo-flows` plugin loads from `/Users/felipesabino/.paseo/worktrees/0wg7m823/paseo-flows/plugin`, not from this worktree (`paseo plugin ls paseo-flows`). Running this build needs the shared plugin source pointed here, which changes Felipe's live plugin.
2. Dry run is OFF (`~/.paseo-flows/dry-run` absent). Turning it on and reloading is the only safe way to run a scratch flow without creating real agents. That is a change to shared state.
3. No screenshot tool was available to this seat for the Paseo UI.

## Per-change result

| # | Change | Unit evidence | Live result | Screenshot |
|---|---|---|---|---|
| 1 | Ship step (push → PR → merge, cleanup) | `plugin/server/engine/ship.test.ts`: 4/4 pass | **Not verified live** | none |
| 2 | Done check (deliverable, committed artifact, clean tree) | `plugin/server/seat-repo.test.ts`: 3/3 pass | **Not verified live** | none |
| 3 | P-RESUME trace and fix | `docs/research/flow-resume-trace.md` records root cause: P-RESUME is a consequence of the missing ship step (P-MERGE). Delivery was receipted and processed. Change 1 removes it. | Trace is a document; not re-checked against `flows.db` events | none |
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
