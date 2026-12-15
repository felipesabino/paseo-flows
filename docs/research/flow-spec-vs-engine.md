# Flows spec vs engine · capability audit

Date: 2026-12-15. Auditor: Claude Sonnet 4.6.

## Sources

| Id | File | Role |
|---|---|---|
| **spec** | Accepted prototypes A/B/C (`prototypes/accepted/`), capability matrix (`docs/capability-matrix.md`), feature comparison (`docs/flows-feature-comparison.md` in git at 16982d2), progress journal (`docs/progress.md`). The original `Paseo-Flows-Handoff.md` is not in the repo (see `docs/progress.md:3`). | Operationalized spec |
| **engine** | `plugin/server/engine/plan.ts`, `reduce.ts`, `schedule.ts`, `gates.ts`, `nodes.ts`, `waits.ts`, `stops.ts` | Implementation |
| **domain** | `plugin/shared/domain.ts` | Canonical types |

---

## Three spec questions

### (a) End-to-end artifact, definition of done, rework after rejection

**End-to-end artifact.** The plan carries a `done` string (`domain.ts:49`). Each seat carries an optional per-seat `done` criterion (`domain.ts:20`). When a seat reports, the seat agent sends `predicateMet: boolean` and an `Artifact` object in the `turn.completed` event. `reduce.ts:149-162` checks both: a turn that completes with `predicateMet: false` or no artifact fails the seat with the reason "The done predicate is not met." or "The turn ended without the required artifact." The brief sent to each seat includes both the per-seat and the whole-flow done criterion (`schedule.ts:112-113`).

**Definition of done checked before start.** `checkPlan` (`plan.ts:7`) runs at `flow.created` (`reduce.ts:27`). It checks duplicate IDs, missing dependencies, missing profiles, missing adapters, and graph cycles. It does NOT check whether the `done` criterion text is achievable or complete. The plan preview shows the done predicate to the user before launch (`capability-matrix.md` B, "Plan preview: done predicate", status Simulated), but no server-side check runs against the done text before launch. No `checkDone` or equivalent function exists in the engine.

**Rework after a rejected step.** When a gate receives `REJECT`, `reduce.ts:198-199` sets the gate to `failed` with the rejection reason. `schedule.ts:12-19` (`needsMet`) then marks every downstream required step as `"dead"` with reason "A required step before X failed. Choose a labeled partial merge or retry it." No rework node is created automatically. The user can add a seat at runtime via `node.forked` or `node.added` (`reduce.ts:57-75`), but only seats (`kind: "seat"`) can be added this way (`reduce.ts:66`). There is no loop-back or `goto` mechanic. `docs/flows-feature-comparison.md` (16982d2) row N5: "F · No: no outcome-driven step loop."

---

### (b) Engine behaviour on rejection; runtime node addition

**Gate rejection path.**

1. `action.answered` with `ev.choice === REJECT` (`reduce.ts:192-199`).
2. Gate node status → `failed`.
3. Next `schedule` call: `needsMet` returns `"dead"` for every step whose `required` dependency failed (`schedule.ts:16-18`).
4. Dead steps set their reason but do not launch.
5. No new node is created; no retry is queued.

**Seat failure path.** `turn.completed` with `predicateMet: false` or missing artifact (`reduce.ts:158-162`): seat status → `failed`. Downstream steps follow the same dead-step path. The user can fork or follow up manually.

**Runtime node addition.**

- `node.added` (`reduce.ts:57`): adds a new seat to the plan. Only `kind: "seat"` is allowed (`reduce.ts:66`). The plan is re-validated with `checkPlan` (`reduce.ts:67-69`). If the flow was already `done`, it reopens to `running` (`reduce.ts:74`).
- `node.forked` (`reduce.ts:57`): same rules; additionally requires `spec.forkOf` to name an existing step, and refuses a fork off a blind Arena candidate until the selection is made (`reduce.ts:63`).
- Adapters, gates, and joins cannot be added at runtime.

---

### (c) PR creation, merge to main, human validation

**PR creation.** The engine issues a `deliver` command (`reduce.ts:288`) when a merge is confirmed. `deliver` sends a text message to the origin chat agent. No GitHub or git PR is opened by the engine. `docs/flows-feature-comparison.md` row N16: "F · No: delivers one text message to the origin chat (`plugin/shared/delivery.ts`); it opens no PR."

**Merge to main.** Isolated seats commit to `flows/<flow-id>/<step>-<n>` branches in the origin repo (`docs/README-flows.md:53`). These branches are kept after the flow ends. Merging them to main is a manual step outside Flows. The "Delete seat branches" operation deletes the branches but does not merge them (`reduce.ts:291-305`).

**Human validation of a prototype.** The Arena and Interrogate templates launch a verifier seat and a judge; both run inside the flow (`capability-matrix.md` C, "Arena: frozen inputs, rubric, blind comparison, pick, verifier", status Live). The native-app walkthrough (`docs/native-walkthrough.md`) is a manual check outside the flow, run by Felipe (`capability-matrix.md` Release checks, "Native desktop walkthrough: Simulated (dry run), passed 22 of 22"). No engine node type models a "human opens the app and validates it" step.

---

## Capability table

| # | Capability | Spec reference | Code reference | Classification |
|---|---|---|---|---|
| C1 | Per-seat done criterion (text, in brief) | Prototype B plan preview; `domain.ts:19-20` | `domain.ts:20`, `schedule.ts:112` | **specified-and-built** |
| C2 | Whole-flow done criterion (text, in brief) | Prototype B plan preview; `domain.ts:49` | `domain.ts:49`, `schedule.ts:113` | **specified-and-built** |
| C3 | `predicateMet` enforced at turn end | Implicit in done criterion | `reduce.ts:149-162` | **specified-and-built** |
| C4 | Structural plan validation before launch | Prototype B plan preview | `plan.ts:7`, `reduce.ts:27` | **specified-and-built** |
| C5 | Done-criterion quality check before launch | Never mentioned in spec or prototypes | — | **never-specified** |
| C6 | Gate: Approve/Reject choice | Prototype B merge preview; `capability-matrix.md` B | `reduce.ts:191-199`, `gates.ts:32` | **specified-and-built** |
| C7 | Gate rejection marks downstream dead | Implicit in DAG model | `schedule.ts:16-18` | **specified-and-built** |
| C8 | Automatic rework node after gate rejection | Never mentioned in spec | — | **never-specified** |
| C9 | Bounded loop back to an earlier step | `flows-feature-comparison.md` row 1: "Flows cannot route a review outcome back to an earlier step" | — | **specified-not-built** (gap vs L/P; not in Flows spec) |
| C10 | Manual fork or add seat at runtime | Prototype B "Fork with child edge" (Live, `capability-matrix.md`) | `reduce.ts:57-75` | **specified-and-built** |
| C11 | PR creation from seat branches | Never in accepted prototypes; `flows-feature-comparison.md` row 4: "F · No" | — | **never-specified** |
| C12 | Git merge of seat branches to main | Never in spec or prototypes | — | **never-specified** |
| C13 | Arena/Interrogate verifier seat (in-flow validation) | Prototype C, `capability-matrix.md` C (Live) | `plugin/shared/templates.ts`, `schedule.ts:77` | **specified-and-built** |
| C14 | Human validates native app (in-flow step) | Never modeled as an engine node | — | **never-specified** |
| C15 | Arena integrate seat (merge winning candidate code) | `capability-matrix.md` C "Not built" (issue 24) | — | **specified-not-built** |
| C16 | Merge dedup / conflicting-conclusion flag | `capability-matrix.md` B "Not built" | — | **specified-not-built** |
| C17 | Per-step restart command | `flows-feature-comparison.md` row 3: "Flows restarts waits and offers a retry, but has no command to restart one named step" | — | **specified-not-built** |
| C18 | Seat branches kept after flow, manual cleanup | `docs/README-flows.md:53`, `docs/runbook.md:110` | `reduce.ts:291-305` | **specified-and-built** |

---

## Notes

- The original spec doc (`Paseo-Flows-Handoff.md`) is not in the repo. All spec references are to the accepted HTML prototypes and capability matrix, which are the operative design artifacts.
- C5 (done-criterion quality check before launch) has no spec mention and no code. It is not a gap; it was never an intent.
- C8 (automatic rework after rejection) likewise has no spec mention. The user must fork manually (C10).
- C9 (bounded loop) is a gap identified by the feature comparison against paseo-playbooks and poteto-mode. The Flows spec never promised it; it is an improvement opportunity.
- C11–C12 (PR creation, merge to main) are outside the Flows delivery model. Flows delivers a chat message; git operations after that are user work. No spec ever promised them.
- C15 (integrate seat) is explicitly "Not built" in the capability matrix (issue 24). The spec prototype shows selection but not integration.
