# Tesselo contracts Flows needs

Status: **none of these contracts is known.** Flows has a simulator (`plugin/server/tesselo-sim.ts`) and a read-only path. It has no Tesselo client and sends no command to Tesselo. Do not infer production commands from this file.

## How Flows talks to Tesselo

Flows only reads. A wait step runs a committed, read-only status script from the origin workspace: `.paseo/flows/scripts/tesselo-status` (the script rules are in `docs/progress.md`, "Script source rule"). The script answers with an exit code and one last stdout line.

- Exit 0: the condition holds. Exit 75: not yet. Any other code: failed.
- The last line may be one JSON object (validated by `StatusLineSchema` in `plugin/server/scripts.ts`):

```json
{"message":"run-1 running · 50%","progress":50,
 "lease":{"holder":"run-1","mine":true,"expires":"2026-12-14T15:10:00Z"},
 "submission":{"key":"ingest-v2.4","state":"found","jobId":"run-1"},
 "revision":"sha256:5c1e…","dataCheck":{"ok":true,"detail":"rows +2.1%"}}
```

- A line that starts with `{` but does not validate makes the check **unknown**, never success.
- Arguments name what to read: `submission=<key>`, `lease=<resource>`, `env=<env>`, `validate`.
- The simulator's `run(args)` prints exactly this line. Tests and dry run use it in place of the script.

To plug in a real script: commit `tesselo-status` (executable, read-only) in `.paseo/flows/scripts/`. Use it in a plan as `adapter: {script: "tesselo-status", args: [...]}`. Flows pins its sha256 at launch.

**Known limit: omit `revision` for now.** Flows compares it with the digests the gates approved. Today those are digests of the seats' reports (`sha256:` plus 16 hex characters), not image digests. A real deployed revision would never match, so the first check would raise a stale authorization and block the release (it fails closed). Report `revision` only once the build step's artifact digest is the deployed image digest, or a gate pins an explicit revision.

## What the engine does with the facts

| Fact | Engine rule |
|---|---|
| `lease.mine` was true, now false (and the run did not just end), or `expires` has passed | Lease lost: blocks release actions |
| `submission.state` = `unknown` | Unknown submission: blocks release actions; the step never counts as done |
| `revision` not among the digests the release gate approved | Stale authorization: blocks release actions |
| `dataCheck.ok` = false | Failed data check: the step fails and blocks release actions |

A blocker clears only when a later check proves the opposite. See `docs/progress.md`, decisions of step 4b.

## Missing contracts (6)

| # | Contract | Simulator stand-in | Unknown | Question for the Tesselo owners |
|---|---|---|---|---|
| T1 | Status reporting | `status(jobId)`: queued, running, succeeded, failed, cancelled, percent | The status API or CLI, its auth, its states, whether progress is measurable, whether it pushes completion events | How do we read one job's state and progress read-only, with which credential? Is there a completion event or webhook, with a sequence number? |
| T2 | Lock acquire, renew, lease loss | `lease(resource)`: holder and expiry; runs take, renew and release the lease themselves | Who acquires the lock (the job, the scheduler, an operator), the lease TTL, how renewal works, how to read the holder | Which component holds the eu-west lock during a run? Can we read holder and expiry without taking it? What is the TTL and who renews it? |
| T3 | Submission correlation | `findSubmission(key)`: one job, none, or unknown (forgotten or ambiguous) | Whether a submission carries a client key we choose, and whether the scheduler can look it up | Can a submission carry an idempotency or correlation key? How do we find the job for a key after a lost receipt? |
| T4 | Deployed revision identification | `deployedRevision(env)` | How an environment reports what is deployed (image digest, commit, tag) | How do we read the revision running in eu-west, as a digest we can compare with the authorized one? |
| T5 | Cancellation | `cancel(jobId)`: confirmed or unknown. Flows never calls it. | The cancel command, its auth, how cancellation is confirmed | Who may cancel a run, with what command, and how is the cancellation confirmed? |
| T6 | Output validation | `validate(jobId)`: pass or fail with a reason, after success | Which checks exist (schema, keys, freshness, row counts), where results live | Is there a data-check result we can read per run? Which tolerances apply? |

## Not built on purpose

- Any write: submit, deploy, acquire, renew, release, cancel. Each needs its contract and Felipe's explicit authorization.
- Remote cancellation from the UI. "Cancel flow" stops local scheduling only; the step reason says remote work needs its own cancellation.
