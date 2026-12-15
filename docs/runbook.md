# Paseo Flows · recovery runbook

Every command below was run on 2026-12-14 against copies of the dry-run database in `/tmp/flows-runbook`. Reads are safe while the plugin runs (the databases use WAL). Back up before any write.

## Where data lives

| Path | Content |
|---|---|
| `~/.paseo-flows/flows.db` | Live flows: event log (`events`), command outbox (`outbox`), refused events (`rejections`), drafts, profiles, tool reports |
| `~/.paseo-flows/flows-dry.db` | Dry-run flows. They never mix with live ones. |
| `~/.paseo-flows/dry-run` | Marker file. While it exists, no agent is created or messaged. |

`PASEO_FLOWS_DIR` in the plugin's environment replaces `~/.paseo-flows`. Flow state is not stored: the plugin rebuilds it by replaying `events` in `seq` order at every start. The remote job simulator of dry run lives in memory; a reload resets it.

Set the database for the commands below:

```sh
DB=~/.paseo-flows/flows.db      # or flows-dry.db
```

## Turn dry run on or off

```sh
test -f ~/.paseo-flows/dry-run && echo "dry run ON" || echo "dry run OFF"
touch ~/.paseo-flows/dry-run && paseo plugin reload paseo-flows      # on
rm ~/.paseo-flows/dry-run && paseo plugin reload paseo-flows         # off: live agents; only with Felipe's approval
```

## Back up and restore

1. Back up (consistent while the plugin runs; never copy the `.db` file alone):
   ```sh
   sqlite3 "$DB" ".backup /tmp/flows-$(date +%Y%m%d-%H%M).db"
   ```
2. Restore a backup, then reload at once so the plugin replays it. In live mode, restore only when no flow is running: after the reload, the backup's `pending` rows run again, and some may already have happened. List them first:
   ```sh
   sqlite3 /tmp/flows-YYYYMMDD-HHMM.db "SELECT op_key, status FROM outbox WHERE status IN ('pending','dispatching','uncertain')"
   sqlite3 "$DB" ".restore /tmp/flows-YYYYMMDD-HHMM.db" && paseo plugin reload paseo-flows
   sqlite3 "$DB" "PRAGMA integrity_check"
   ```

## Inspect the event log

```sh
sqlite3 "$DB" "SELECT flow_id, count(*) FROM events WHERE flow_id <> '*' GROUP BY flow_id ORDER BY max(seq) DESC LIMIT 10"
F=flow-xxxxxxxx
sqlite3 "$DB" "SELECT seq, type, key FROM events WHERE flow_id='$F' ORDER BY seq DESC LIMIT 20"
sqlite3 "$DB" "SELECT key, reason FROM rejections ORDER BY rowid DESC LIMIT 10"
```

What the last checks of each wait reported (lease holder, submission state):

```sh
sqlite3 "$DB" "SELECT seq, json_extract(body,'\$.waitId'), json_extract(body,'\$.ok'), json_extract(body,'\$.submission.state'), json_extract(body,'\$.lease.holder') FROM events WHERE flow_id='$F' AND type='wait.checked' ORDER BY seq DESC LIMIT 10"
```

## Inspect the outbox

```sh
sqlite3 "$DB" "SELECT status, count(*) FROM outbox GROUP BY status"
sqlite3 "$DB" "SELECT op_key, status, tries FROM outbox WHERE status IN ('pending','dispatching','uncertain') ORDER BY seq"
```

- `pending`: runs at the next drain (every 30 s). `dispatching`: was running when the plugin stopped; the next start settles it.
- `uncertain`: the effect may have happened. Flows never replays it. Reconcile it (below).
- `dropped`: a launch or send of a cancelled flow, or a check whose wait had ended. Nothing reached the remote.

## Reconcile an uncertain operation

1. Find it: the step shows **Unknown** with "receipt missing", or the merge shows "Delivery receipt missing". The outbox row is `uncertain`.
2. Look in Paseo. A launch creates an agent titled `<step>#<n> · <profile>`: `paseo ls -a`. A message or merge shows in the chat.
3. In Flows, open the step (or the merge) and answer **Did the … happen?**: "It happened" (a launch needs the agent ID) or "It did not happen". For a launch or a message, Flows then runs it again with a new key. For a merge, the preview reopens and you send it again.

Never insert events into the database by hand: the plugin enqueues commands only when it applies an event itself.

## Recover after a crash

```sh
paseo plugin reload paseo-flows
paseo plugin ls paseo-flows        # STATUS must be running
sqlite3 "$DB" "SELECT op_key, status FROM outbox WHERE status IN ('dispatching','uncertain')"
```

At start the plugin replays the log, then settles every `dispatching` row before it schedules anything: a check runs again (checks are read-only), any other operation is inspected; an inconclusive inspection becomes `uncertain`. Reconcile those.

## Unblock or close a stuck flow

- **Release blocked** (lease lost, unknown submission, stale authorization, failed data check): open the Inbox. **Recheck now** runs the check; only a check that proves the problem gone clears it. **Stop the release** cancels every release step not done yet.
- **Waiting forever**: open the step, read Last output and the telemetry line, press **Check now**.
- **Close the flow**: **Cancel flow** in the flow bar. It stops local scheduling and monitoring only. Remote work (a remote run) needs its own cancellation; Flows has none (`docs/remote-job-contract.md`, T5).

## Seat worktrees (isolated seats)

A seat whose profile access is `isolatedWorktree` or `disposableTestCopy` runs in its own Paseo worktree workspace, never in the origin checkout. Live, Flows admits such a seat only when the origin directory is a git checkout.

- **Create.** At launch, Flows creates a background worktree workspace from the origin checkout (`branch-off`). Its branch is `flows/<flow-id>/<step>-<n>`, for example `flows/flow-1a2b3c4d/A-1`. The verifier branches off the picked candidate's branch. The workspace metadata holds `flow.id`, `flow.op` (the launch key) and `flow.copy`. The agent starts inside that workspace.
- **Crash.** A launch that dies after the workspace exists finds it again by its launch key or branch, and creates only the agent. One copy and one agent per launch.
- **Cleanup.** When a flow ends (done or cancelled), Flows archives its seat workspaces once (outbox op `<flow-id>:cleanup:<attempts>`). Paseo then removes the worktree folder; it keeps a worktree with uncommitted changes. The branch and its commits stay (checked on 2026-12-15 in a scratch repo). Seats are told to commit before they report.
- **Kept.** A done flow with a failed step keeps its copies for inspection. So does a flow that waits on you (for example "No winner" leaves the verifier blocked); cancel it to archive them. A follow-up or fork after cleanup cannot reach an archived seat: start a new flow from the branch.

Find a flow's copies and branches:

```sh
paseo workspace ls --background | grep flows/
git -C <origin checkout> branch --list 'flows/*'
```

Archive a kept copy by hand with `paseo workspace archive <workspace-id>` (or `archive_workspace`).

**Delete seat branches.** On a done or cancelled flow, the flow bar lists the flow's seat branches and offers **Delete seat branches**. Confirm the list. Flows then runs `git worktree prune` and deletes only those branches under `flows/<flow-id>/` in the origin repo (outbox op `<flow-id>:delete-branches:<n>`, idempotent, re-run after a crash). `git worktree prune` acts on the whole repo: it forgets any worktree whose folder is missing (for example one on an unmounted disk). It refuses, deleting nothing, while any listed branch is checked out in a seat copy that is still open; archive that copy (`paseo workspace archive <id>`), then try again. The commits that only these branches hold are gone after that. Branches outside `flows/<flow-id>/` are never touched.
