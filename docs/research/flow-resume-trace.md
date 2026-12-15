# P-RESUME trace: flow-6f5528da, origin 3e5efe13

Date: 2026-12-15. Ref: `docs/research/flow-end-to-end-gaps.md` §4, D5.

## Verdict

P-RESUME is **not a lost delivery**. Both merge deliveries were sent, receipted and processed by the origin. The "resume work" message was user re-engagement after a conversational dead end: the origin told the user to press a button that was no longer visible, because it confused "Review merge" (a findings delivery) with a git merge.

**Reclassification:** P-RESUME is a consequence of P-MERGE (no ship step), not an independent implementation gap. Change 1 (the ship step) removes it.

## Timeline

All times UTC, from engine clock (`Date.now()/60000`; `plugin/server/runtime.ts:43`).

| Time | Event | Evidence |
|---|---|---|
| 15:04:39 | D1 completes (turn.completed, seq 315) | `events` seq 315, `at` 29955784.656 |
| 15:04:41 | C1 and V1 launched | seq 316, 317 |
| 15:05:31 | C1 completes | seq 318 |
| 15:05:57 | First merge previewed (D1+C1 findings) | seq 319, mergeId `m-kmxou3ajl6mqus5lb` |
| 15:06:27 | First merge confirmed and receipt | seq 320–321, receipt `4e79bd07`, tries=1 |
| 15:06:40 | V1 completes | seq 322 |
| 15:06:48 | Second merge confirmed and receipt | seq 324–325, receipt `b0518cee`, tries=1 |
| ~15:07–15:30 | Origin receives both deliveries as [User] messages; processes V1 findings; user sends three sets of choices; origin applies choices, runs live checks | `get_agent_activity(3e5efe13)`: two "[User] Flow update" entries, then "[User] 1: keep prototypes/…", "[User] A: fix the narrow…" |
| ~15:30 | User: "Merge the D1 branch through Review merge in Flows." | activity entry |
| ~15:31 | Origin investigates; says: "press 'Review merge' on flow 6f5528da" | activity entry |
| ~15:32 | User: "resume work" | activity entry. Origin thought: "Maybe the merge request never arrived, or he pressed the button himself." |
| 15:37:56 | PR #8 merged on GitHub | commit 98eb4ea |

The gap between the last engine event (15:06:54) and "resume work" (~15:32) is approximately 25 minutes, filled by choices, live checks and conversation about the merge.

## Evidence that deliveries were not lost

| Check | Result | Source |
|---|---|---|
| Outbox status for both deliveries | `done`, tries=1 each | `outbox` table: `flow-6f5528da:m-kmxou3ajl6mqus5lb:deliver:1`, `flow-6f5528da:m-kmxou4btuxy96krmk:deliver:1` |
| Engine receipt events | seq 321 (receipt `4e79bd07`), seq 325 (receipt `b0518cee`) | `events` table, `type=merge.receipt` |
| Activity log shows deliveries arrived at origin | Two "[User] Flow update · Redesign the Flows graph…" entries in `get_agent_activity(3e5efe13)` | First says "Included: D1 r1, C1 r1. Not included yet: V1." Second says "Included: V1 r1." |
| No op.uncertain or op.reconciled events | Zero events of these types in flow-6f5528da | `events` table: 13 events, none of type `op.uncertain` or `op.reconciled` |
| No non-done outbox entries targeting 3e5efe13 | All 6 outbox rows with `agentId` 3e5efe13 have status `done` | `outbox` table filtered by agent ID |
| `readyToMerge` returns false after both receipts | `mergeBasis(f)` is empty because `f.delivered[id] >= n.outputRev` for all done seats | `plugin/shared/delivery.ts:11–14`. The "Review merge" button disappears; the user could not have pressed it again. |
| No rejection for a third merge attempt | Zero rows in `rejections` table for flow-6f5528da | `rejections` table |
| "resume work" is not automated | No hook, schedule or script sends this phrase | grep of `~/.paseo/`, `~/.claude/`, and the plugin source |

## Root cause

The origin received both deliveries and presented them. The user then said "Merge the D1 branch through Review merge in Flows," meaning to merge the git branch to main. The origin misread this as a request to press the "Review merge" button in the Flows screen. It said:

> "in the Flows screen, open flow 6f5528da, press 'Review merge', then approve D1."

But "Review merge" is a findings delivery, not a git merge. After both deliveries, `readyToMerge` was false and the button was gone. The origin was asking the user to do something impossible. The user said "resume work" to re-engage.

The origin's own thought after "resume work" confirms this: "Maybe the merge request never arrived, or he pressed the button himself." After checking, the origin concluded: "Review merge in Flows only delivers the seats' reports to this chat. It doesn't merge git branches."

## Causes ruled out

| Hypothesis | Ruled out by |
|---|---|
| Delivery silently dropped by Paseo API | Both deliveries appear as [User] messages in `get_agent_activity(3e5efe13)` |
| Delivery failed and was retried | Outbox tries=1 for both; no `op.uncertain` events |
| Delivery lost at restart/recovery | No `dispatching` rows; `runner.recover()` path never ran |
| `MAX_TRIES` exhausted without effect | Tries=1; `MAX_TRIES=3` never reached (`plugin/server/engine/runner.ts:29`) |
| Cancelled first flow left a dangling delivery | The cancelled flow (not 6f5528da) has no outbox rows |
| Paseo daemon restart dropped a queued message | No evidence of restart between delivery and "resume work"; both receipts recorded |
| Automated "resume work" from a hook or schedule | grep found no matching hook or schedule |

## Code paths examined

- `reduce.ts:288` (`merge.confirmed` → `deliver` command): worked as designed. Both merges emitted a `deliver` command.
- `runner.ts:92` (execute → deliver → receipt): both deliveries completed on first try. The error/inspect path (`runner.ts:104–106`) was never entered.
- `runner.ts:29` (`MAX_TRIES = 3`): not reached. Tries were 1.
- `reduce.ts:137` (`op.reconciled` for merges): never triggered. No `op.uncertain` event exists.
- `reduce.ts:311` (`merge.receipt`): called twice, once per delivery. Both marked `delivered` by `gates.ts:6–10`.
- `paseo-adapter.ts:117–121` (`deliver` → `post` → `send`): the receipt is `messageIdFor(cmd.opKey)`, a locally-generated UUID from the opKey hash, not a server confirmation. The HTTP request succeeding does not prove the message reached the agent. However, the activity log confirms both messages arrived.
- `paseo-adapter.ts:159–164` (`post` → `agents.ref(agentId).send(text, { activeTurnBehavior: "queue" })`): `queue` means mid-turn messages are queued and delivered when the turn ends. Both messages arrived, so the queue worked.
- `delivery.ts:11–14` (`mergeBasis`): after both receipts, `f.delivered[id] >= n.outputRev` for all done seats, so the basis is empty and `readyToMerge` returns false.

## Potential improvement (not a fix for this case)

The delivery receipt is locally generated (`paseo-adapter.ts:120`, `messageIdFor`), not a server-confirmed delivery. If the Paseo `send()` API accepts the HTTP request but silently fails to deliver the message, the engine marks it `done` without verification. The `inspect()` path (`paseo-adapter.ts:146–150`) checks the timeline but only runs on errors. For this case, both deliveries arrived, so this did not cause the problem. If a future delivery is silently dropped, the engine would not detect it.

## Impact on the ranked changes

P-RESUME was the sole counted implementation-gap instance (1 of 20 post-flow instances, §1 of the gaps report). This trace reclassifies it: the delivery worked, and the resume was caused by the missing ship step (P-MERGE). Change 1 (the ship step) would have made the git merge automatic, removing the conversational dead end that led to "resume work."

The implementation-gap count drops to **0**. The 20 post-flow instances remain, but their classification shifts: 13 improvements, 5 spec gaps, 1 reclassified (P-RESUME → P-MERGE consequence), 1 not reproducible (P-STALL).
