# Paseo Flows · prior-art feature map

Date: 2026-12-15. Author: Claude Sonnet 4.6.

---

## Comparison session

| Field | Value |
|---|---|
| Session ID | `649ed345-c56d-4082-b021-9d194080c87b` |
| Worktree | `~/.claude/projects/-Users-felipesabino--paseo-worktrees-2v94nyge-tough-bat/` |
| Line in transcript | Line 2915 (assistant): "I read the Playbooks docs and code." |
| Conclusion | Keep building Flows, narrow it to what Playbooks lacks. Borrow script steps for step 4. Borrow a typed `report_step_result` tool (closes issue 11). Do not copy the LLM manager. |

The session ran under `/pstack:poteto-mode` while building Prototype C. It compared Paseo Flows against Paseo Playbooks (by lerenn). No other documented session explicitly compares Flows against pstack or Playbooks at the same time; this is the single prior-art session for all three.

---

## Sources

| Id | Location | Role |
|---|---|---|
| **playbooks-cmp** | Transcript `649ed345` line 2915 (this machine) | Playbooks vs Flows comparison with table |
| **arena** | `~/.claude/plugins/marketplaces/cursor-plugins/pstack/skills/arena/SKILL.md` | Arena skill |
| **swarm** | `~/.claude/plugins/marketplaces/cursor-plugins/pstack/skills/swarm/SKILL.md` | Swarm skill |
| **interrogate** | `~/.claude/plugins/marketplaces/cursor-plugins/pstack/skills/interrogate/SKILL.md` | Interrogate skill |
| **hillclimb** | `~/.claude/plugins/marketplaces/cursor-plugins/pstack/skills/poteto-mode/playbooks/hillclimb.md` | Hillclimb playbook |
| **feature-pb** | `~/.claude/plugins/marketplaces/cursor-plugins/pstack/skills/poteto-mode/playbooks/feature.md` | Feature playbook |
| **bug-fix-pb** | `~/.claude/plugins/marketplaces/cursor-plugins/pstack/skills/poteto-mode/playbooks/bug-fix.md` | Bug-fix playbook |
| **opening-pr** | `~/.claude/plugins/marketplaces/cursor-plugins/pstack/skills/poteto-mode/playbooks/opening-a-pr.md` | Opening-a-PR playbook |
| **shipping-pb** | `~/.claude/plugins/marketplaces/cursor-plugins/pstack/skills/poteto-mode/playbooks/shipping.md` | Shipping playbook |
| **verify-ship** | `~/.claude/plugins/marketplaces/cursor-plugins/pstack/docs/guide/06-verify-and-ship.md` | Verify-and-ship guide |
| **flows-engine** | `plugin/server/engine/plan.ts`, `reduce.ts`, `schedule.ts` | Engine implementation |
| **flows-domain** | `plugin/shared/domain.ts` | Canonical types |
| **flows-research** | `docs/research/flow-spec-vs-engine.md` | Capability audit (this branch) |

---

## Gap-by-feature table

Five gap areas from the task brief. Each row names the pstack or Playbooks feature that addresses the gap, with the source, and a reuse/adapt/skip label.

### Gap 1: Definition-of-done gate before start

The engine runs `checkPlan` at `flow.created` (`plan.ts:7`, `reduce.ts:27`). It validates graph structure only: no cycles, no missing deps, no unknown profiles. No semantic check on whether the `done` criterion text is achievable or complete exists. The plan preview shows the done predicate to the user before launch, but no server-side semantic validation runs. Source: `flows-research` C4 (built) and C5 (never-specified).

| Feature | Source | Label | Reasoning |
|---|---|---|---|
| **Stop predicate with a floor on attempts** (declare target + minimum iterations before launch) | `hillclimb` step 1 | adapt | The stop predicate pattern translates to a "done criterion must name a verifiable condition" check that the planner enforces before confirming the plan. The hillclimb form is quantitative; Flows needs a qualitative analogue. |
| **"Done check" in every prompt** (feature/bug-fix playbooks require the done condition in the first prompt) | `feature-pb` step 1, `bug-fix-pb` step 1, `verify-ship` §1 | adapt | pstack puts the done condition in the user's prompt. Flows could expose a "how will we know this is done?" field in the plan preview and require it before launch. Exact form differs; the principle reuses. |
| **Prove It Works principle** (verify against the real artifact before declaring done) | `verify-ship` §1, `feature-pb` step 5 | adapt | This becomes a verifier seat required at the end of a standard plan. Currently optional and manual. |

### Gap 2: Rework or retry loops after a rejected step

When a gate receives `REJECT`, the engine marks the gate `failed` and all downstream required steps `dead`. No automatic rework node is created. The user may fork or add seats manually (`reduce.ts:57-75`), but only seats, and only by explicit user action. No loop-back or `goto` mechanic exists. Source: `flows-research` C8 (never-specified), C9 (never-specified in Flows spec; gap vs Playbooks/pstack).

| Feature | Source | Label | Reasoning |
|---|---|---|---|
| **Keep-or-revert loop** (hillclimb: one change, one measurement, keep or revert; never stack untested changes) | `hillclimb` step 5 | adapt | Flows would need a "rerun seat" action on a failed node that creates a fresh seat with the same profile and task. The keep/revert loop is not a free-form fork; it is a typed retry. The loop-back graph arc is not representable in the current DAG model. Needs a schema change. |
| **Adversarial round reruns** (interrogate: findings respawned on a clean copy; each finding proven by a run) | `interrogate` Verify section | reuse-as-is | The Interrogate template already exists in Flows (`plugin/shared/templates.ts:92`). Its reproducer seat pattern directly implements "re-run the failing check on a clean copy." No schema change needed. |
| **Bounded loop-back (outcome-driven step routing)** | `playbooks-cmp` row: "Flows cannot route a review outcome back to an earlier step" | skip | The Flows DAG model has no `goto` or loop arc. Adding one requires a schema change and breaks the topological-order invariant. The comparison session concluded this is a known gap vs. Playbooks; it was not added to the spec then and is not committed now. |

### Gap 3: Dynamic branches added at run time

`node.added` and `node.forked` exist and allow adding seats to a running flow. Only `kind: "seat"` is allowed; adapters, gates, and joins cannot be added at runtime. `checkPlan` reruns on each addition. Source: `flows-research` C10 (specified-and-built).

| Feature | Source | Label | Reasoning |
|---|---|---|---|
| **Per-candidate worktrees in arena** (arena Phase A step 4: each candidate gets its own output location, a git worktree where possible) | `arena` Phase A | reuse-as-is | Flows already isolates seats in `flows/<flow-id>/<step>` branches. The arena worktree pattern already applies. No change needed for isolation. |
| **Swarm worker fan-out at runtime** (swarm Phase B: spawn all N workers in one message) | `swarm` Phase B | adapt | Flows has `node.added` for sequential additions. A "fan-out action" that adds N seats at once from a template would match the swarm shape. Currently requires N separate `node.added` events. The adaptation is a UI convenience, not a schema change. |
| **Adding adapter, gate, or join nodes at runtime** | `flows-domain` `domain.ts:66` | skip | The engine rejects any runtime-added node that is not `kind: "seat"` (`reduce.ts:66`). Allowing adapters or gates at runtime would require plan re-validation and ordering changes. No prior art from pstack motivates this; skip. |

### Gap 4: Built-in PR or ship steps

The engine delivers findings as a text message to the origin chat agent (`reduce.ts:288`, `delivery.ts`). No GitHub PR is opened. Seat branches remain in the origin repo after the flow ends. Merging them is a manual step. Source: `flows-research` C11 (never-specified), C12 (never-specified).

| Feature | Source | Label | Reasoning |
|---|---|---|---|
| **Opening a PR playbook** (run at the end of every other pstack playbook; `gh pr create` or `origin pr create`) | `opening-pr` | adapt | Flows could add an `adapter` step with script `open-pr` committed in the origin workspace. The `adapter` node kind already exists and runs committed scripts. The Opening-a-PR playbook's "rebase into small commits, body under 40 lines" logic becomes the script. Effort: medium (the script + adapter config). |
| **Shipping playbook** (one fresh agent per PR verifies before merge; lands contiguous verified run from bottom) | `shipping-pb` | adapt | A Flows plan could include an optional "ship" adapter after the merge gate. The Shipping playbook's "verified before armed" gate maps to the existing gate node with a verifier seat upstream. Adapt, do not copy: Flows has no Origin CLI and ships one flow at a time, not a stack. |
| **Playbooks script steps for CI/deploy waits** | `playbooks-cmp` row: "Waits (CI, deploy): Script steps (Playbooks) vs Step 4 not built (Flows)" | reuse-as-is | The comparison session already chose this: step 4 uses committed scripts, not custom CI adapters. Already implemented in the current engine. No further action needed here. |

### Gap 5: Human validation checkpoint

Gate nodes exist and require explicit human approval before the flow proceeds (`reduce.ts:191-199`). The merge review (accept/defer/reject/challenge each finding) is a second human checkpoint. No engine node models "human opens the app and validates it." Source: `flows-research` C6 (built), C14 (never-specified).

| Feature | Source | Label | Reasoning |
|---|---|---|---|
| **Prove It Works / verification skill** (agent verifies the real artifact, e.g. drives the app via a control skill, before the PR step) | `verify-ship` §3-4, `feature-pb` step 5 | adapt | A verifier seat (already supported) with a task that uses `docs/native-walkthrough.md` or a similar driver script is the Flows equivalent. The pstack pattern of "a named skill the agent runs" adapts to a seat task + adapter. |
| **Arena gate: human picks winner before verifier runs** (arena Phase D pick, then Phase F verify) | `arena` Phase D-F | reuse-as-is | Flows Arena template already has a pick gate and a verifier seat (`capability-matrix.md` C, Live). The gap is C15 (integrate seat, not built), not the validation checkpoint itself. |
| **Interrogate: human sees findings, decides to fix** (interrogate surfaces findings only; human decides what to do) | `interrogate` Output | reuse-as-is | The Flows merge preview (accept/defer/reject/challenge per finding) covers this. No change needed. |
| **"Native app walkthrough" as a gate step** | No prior art from pstack or Playbooks; pstack's control skill is repo-local | skip | No prior art addresses a human opening a native desktop app and validating behavior as an engine node. Would require a new node kind or a manual gate with explicit instructions. Skip until a native-app verifier skill exists. |

---

## Skills read but not mapped

**setup-pstack** (`~/.claude/plugins/marketplaces/cursor-plugins/pstack/skills/setup-pstack/SKILL.md`): configures which model runs per pstack role (feature, bug-fix, arena runners, etc.) by writing `~/.cursor/rules/pstack-models.mdc`. It is a configuration tool, not a workflow feature. It does not address any of the five gaps. The loose analogy to Flows is that pstack's per-role model routing corresponds to Flows' named profiles — each seat in a Flows plan carries a profile that determines provider and model. That analogy is already captured by the existing profile system; setup-pstack adds nothing new to the gap analysis.

---

## Cross-reference with flows-research

The capability audit at `docs/research/flow-spec-vs-engine.md` reaches consistent conclusions on:

- C5 (DoD quality check before launch): `never-specified`. This report recommends adding it via the adapted hillclimb stop-predicate pattern.
- C8 (automatic rework after rejection): `never-specified`. This report recommends the adapt-interrogate reproducer pattern for reruns; loop-back is skip.
- C9 (bounded loop): `specified-not-built` (gap vs L/P). This report labels it skip.
- C11, C12 (PR creation, merge to main): `never-specified`. This report recommends an adapter script (adapt, not skip).
- C14 (human validates native app): `never-specified`. This report labels it skip pending a native verifier skill.

One disagreement: the capability audit classifies C15 (integrate seat) as `specified-not-built`. This report does not map it to a prior-art feature because the gap is about implementation, not about a missing concept from pstack or Playbooks. It is out of scope for this document.
