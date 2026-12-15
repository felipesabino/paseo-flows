# Paseo Flows · install, operate, back up, remove

Paseo Flows is a trusted Paseo plugin. It starts parallel agent seats from a main chat, waits on scripts without a model, collects questions and permissions in one Inbox, and merges findings back to the origin chat once. This page is for the operator. Recovery steps are in [runbook.md](runbook.md). What is proven, and how, is in [capability-matrix.md](capability-matrix.md).

Status: release candidate on fakes, 2026-12-15. Not published. Not deployed.

## Supported versions

| Item | Value |
|---|---|
| Paseo daemon and app | `>=0.21.3` (`plugin/paseo-plugin.json`). Tested on 0.21.3 only. A newer Paseo may change plugin APIs; rerun the tests below after an upgrade. |
| Plugin SDK | `@getpaseo/plugin` 0.21.3 (dev dependency, type-checked) |
| Node in the plugin process | 24 (from the Paseo daemon). `node:sqlite` is required. Tests run on Node 22.18. |
| Providers | Claude Code and Codex, as Paseo reports them. A third provider needs a probe (open issue 23). |
| OS | macOS (tested). Script waits kill process groups; Windows is not tested. |

## Install from a path

The plugin is installed from this repo's `plugin/` folder. Paseo runs it from that folder; there is no build step.

```sh
cd plugin && npm install && npm run typecheck     # dev dependencies, for types and tests only
touch ~/.paseo-flows/dry-run                       # recommended first: dry run, no agent is created or messaged
paseo plugin install "$PWD"                        # trust and install from this directory
paseo plugin ls paseo-flows                        # STATUS must be running
```

After a code change: `paseo plugin reload paseo-flows`. Open **Flows** from the sidebar, or type `/flow` in a chat to bind that chat as the origin.

Release artifact check (not published): `cd plugin && npm pack --pack-destination /tmp/flows-pack` gives `paseo-flows-0.0.0.tgz` (46 files, tests excluded). The extracted package type-checks with the same `tsconfig.json`.

## Configuration

| Setting | Where | Effect |
|---|---|---|
| Dry run | file `~/.paseo-flows/dry-run` | While it exists, no agent is created or messaged. Flows use `flows-dry.db` and the Simulate buttons. Remove it and reload to go live (only with approval). |
| Data folder | env `PASEO_FLOWS_DIR` in the daemon's environment | Replaces `~/.paseo-flows`. |
| Profiles | **Profiles** tab | Provider, model, role and access per seat. Saving makes a new version; running flows keep theirs. |
| Templates | Plan preview | Research, Arena `arena@v1`, Interrogate `interrogate@v1`. Roles are pinned per flow. |
| Script waits | `.paseo/flows/scripts/<name>` in the origin repo | Committed, executable, read-only checks. Exit 0 done, 75 not yet, else failed. The sha256 is pinned at launch. |
| Probe | file `~/.paseo-flows-probe/enabled` | Step 1 capability probe, off by default. Keep it off. |

There are no plugin settings in `~/.paseo`. Flows stores no provider secret.

## Local data

| Path | Content |
|---|---|
| `~/.paseo-flows/flows.db` (+ `-wal`, `-shm`) | Live flows: event log, outbox, drafts, profiles, pending tool reports. SQLite, WAL. Folder mode 0700. |
| `~/.paseo-flows/flows-dry.db` | Dry-run flows, never mixed with live ones |
| `~/.paseo-flows/dry-run` | Dry-run marker |
| `~/.paseo-flows-probe/` | Probe results from step 1 (agent replies, provider lists). Delete it when not needed. |
| Origin repo, branches `flows/<flow-id>/<step>-<n>` | Commits of isolated seats. Kept after a flow ends; **Delete seat branches** removes them. |
| Paseo workspaces titled `<step>#<n> · copy` | Seat worktrees. Archived once all of the flow's output is merged, on cancel, or before **Delete seat branches**. A done flow with a failed step keeps them. |
| `~/.paseo-flows/media/<flow-id>/` | Screenshots a merge delivered, copied from the seat branches so they outlive the seat worktrees. |

Flow state is not stored; the plugin replays the event log at every start.

## Permissions model

- **Trusted plugin.** Paseo plugins run unsandboxed in the daemon, with the operator's account. Flows uses only the Paseo SDK, `git` and committed scripts.
- **Seat mode follows your chat, capped at moderate.** At launch, Flows reads the origin chat's mode and starts each seat in the matching mode of its own provider (table in `plugin/shared/modes.ts`). A dangerous origin mode (Claude Bypass permissions, Codex Full access) is capped: Claude seats get Auto mode and Codex seats get Auto-review. Codex has no planning mode, so a Claude Plan origin gives Codex seats Default Permissions. If Flows cannot read the origin mode, or the mode is not in the table, the seat starts in its provider's default. The plan preview shows each seat's mode, and the inspector shows the mode an attempt got.
- **Pre-approved tools.** Every seat runs its own `flow_report` tool without asking. Seats whose profile access is `webAndOwnReports` (buyer, analyst) also run `WebSearch` and `WebFetch` without asking.
- **Seats ask; you decide.** Every other tool permission shows in the Flows Inbox and the inspector with Allow and Deny, and also in Paseo's native approval surface. Whichever answers first wins; the other closes.
- **Blind candidates.** Until the pick, an Arena candidate shows no profile, provider or model. Permission cards show a neutral label (Shell command, File write) and the command or path only.
- **Isolation.** Builder, challenger and verifier seats run in their own git worktree. Live, Flows refuses them unless the origin is a git checkout.
- **Limits.** A plan cannot raise the operator's launch cap (12). A worker cannot launch managed seats.
- **Scripts.** Run with argv, no shell, no stdin and a minimal env (`PATH`, `HOME`), with a 5 minute timeout. The whole process group is killed on timeout and on plugin stop.
- **Releases.** A release gate approves a pinned digest. A lost lease, unknown submission, failed data check or unapproved revision blocks every release action until a check clears it.

## Log redaction

Flows writes diagnostics only through `plugin/server/log.ts`. Each line is the first line of the message, cut to 200 characters. Emails become `[email]`; bearer tokens, API keys (`sk-…`, `ghp_…`, `xox…-`), JWTs and other 32+ character tokens become `[token]`. Errors log their message only, never the object. Flows passes no prompt or reply text to the logger; an SDK error's first line is logged, cut to 200 characters. The step 1 probe (off by default) writes its own disposable sessions' results to `~/.paseo-flows-probe/`, with emails and tokens scrubbed the same way. A test fails if any other file calls `console` (`plugin/server/log.test.ts`). Read the logs with `paseo plugin logs paseo-flows`.

## Back up and restore

```sh
sqlite3 ~/.paseo-flows/flows.db ".backup /tmp/flows-$(date +%Y%m%d-%H%M).db"     # safe while the plugin runs
sqlite3 /tmp/flows-YYYYMMDD-HHMM.db "SELECT op_key, status FROM outbox WHERE status IN ('pending','dispatching','uncertain')"
sqlite3 ~/.paseo-flows/flows.db ".restore /tmp/flows-YYYYMMDD-HHMM.db" && paseo plugin reload paseo-flows
sqlite3 ~/.paseo-flows/flows.db "PRAGMA integrity_check"
```

Restore live data only when no flow is running: pending rows of the backup run again. Proven on copies: `plugin/server/upgrade.test.ts` and the runbook.

## Upgrade and rollback

- **Upgrade.** Back up both databases, update the code, `npm run typecheck && npx vitest run`, then `paseo plugin reload paseo-flows`. Schema migrations run once at start (schema 1 → 3 proven). To check a copy first: `FLOWS_DB_COPIES=/tmp/a.db npx vitest run server/upgrade.test.ts`.
- **Rollback.** Check out the previous commit of `plugin/` and reload. Proven on a copy of the dry DB (46 flows, 777 events, including the new `branches.*` events): the a936585 build replays it without error, and its state equals the new build's state minus the new `branches` field. An older build ignores event types it does not know, and marks a pending `delete_branches` row done without running it. Migrations only add tables. If in doubt, restore the backup taken before the upgrade.

## Uninstall

1. Finish or cancel running flows (**Cancel flow**). Cancelling stops local scheduling only; remote jobs need their own cancellation.
2. Optional: on each finished flow, **Delete seat branches**.
3. Remove the plugin: `paseo plugin disable paseo-flows` (keeps the configuration) or `paseo plugin remove paseo-flows` (removes it). Paseo stops the plugin; Flows then clears its 30 s timer, drops subscribers, kills running check scripts and closes the database (`plugin/server/lifecycle.test.ts`).
4. Data stays: `~/.paseo-flows/` (databases and dry-run marker), `~/.paseo-flows-probe/`, kept seat branches and archived seat workspaces. Delete them by hand when you no longer need the history: `rm -rf ~/.paseo-flows ~/.paseo-flows-probe`.

Agents that Flows started stay in Paseo as normal background agents; archive them there.

## Test commands

```sh
cd plugin && npm run typecheck && npx vitest run            # 188 tests, fakes only
grep -rlE 'Platform|window\.|document\.' plugin/client          # platform audit: only client/web.ts
# real web client, dry run; stop the servers after each run
node tests/wsproxy.cjs & python3 tests/spa.py &
NODE_PATH=/tmp/pwtest/node_modules node tests/plugin-b-walkthrough.cjs          # 24
NODE_PATH=/tmp/pwtest/node_modules node tests/plugin-c-walkthrough.cjs          # 9
NODE_PATH=/tmp/pwtest/node_modules node tests/plugin-arena-walkthrough.cjs      # 11
NODE_PATH=/tmp/pwtest/node_modules node tests/plugin-reconnect-walkthrough.cjs  # 8
NODE_PATH=/tmp/pwtest/node_modules node tests/plugin-profiles-walkthrough.cjs   # 8, isolated test daemon: see the file header
pkill -f wsproxy.cjs; pkill -f spa.py
```

Desktop app check by hand: [native-walkthrough.md](native-walkthrough.md).

## Known gaps

- Remote jobs: all six contracts are missing (`docs/remote-job-contract.md`). Pipelines run on the simulator and read-only scripts only. No remote cancellation.
- Keep warm (30 min model heartbeat) and its budget cap are not built. Waits use no model.
- A judge runs in a worktree of the same repo. Flows gives it squashed, trailer-free diffs and tells it not to read git history, but `git log --all` could still show a candidate's author. Only the instruction prevents it.
- Arena has no integrate seat; role overrides have no UI and two overrides of one role share a version (issues 24, 27). The pstack revision is not hashed (28).
- Graph zoom, pan, collapse and focus from the prototypes are not built; the graph and list views are. Mid-run constraint edits, reusable presets and JSON export are not built (backup is SQLite).
- After a daemon restart, waits resume only when a hook or RPC hands the plugin the SDK (risk R1).
- The dry-run remote job simulator lives in memory; a reload resets it.
- Supported Paseo range is open-ended; only 0.21.3 is tested.
- Paseo's own approval prompt still shows the provider's tool name (for example `CodexBash`). Answer a blind candidate's permission in the Flows Inbox, not in the Paseo chat.
- **Delete seat branches** runs `git worktree prune` first, which forgets any worktree of the origin repo whose folder is missing.
- Install from the packed tarball was not run (it would change `~/.paseo`); install from the path is proven.
