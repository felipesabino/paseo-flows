# Night run · resume instructions

Read by the 30-minute heartbeat "paseo-flows-night-run". The main chat follows this file when it wakes.

## Job

- Work: Step 4 (narrowed). The full brief and approved decisions are in `docs/progress.md`. The 2026-12-14 rows cover the narrowed scope, script source, cost label and live budget.
- Done when:
  - `prototypes/screenshots/step4-results.json` exists with every check passed.
  - `docs/progress.md` has a "Step 4" review-log row.
  - Issue 11 is closed.
- Live budget for step 4: 4 Claude Haiku sessions in total, including the origin chat. Count sessions before every launch with `paseo ls` or `mcp__paseo__list_agents` (with includeArchived), filtered on title or the scratch workspace `/tmp/flows-step4-scratch`.

## On each heartbeat

1. If a step 4 subagent is still running in this chat, do nothing. Ending the turn is enough.
2. If step 4 is done:
   1. Review the work: typecheck, `npx vitest run`, and the results JSON.
   2. Run the safety checks.
   3. Do the next item under "After step 4" (Felipe's answers).
   4. When nothing is left, delete the heartbeat and report to Felipe with `mcp__paseo__render_ui`.
3. If step 4 is not done and no subagent is running (the session dropped or the tokens ran out):
   1. Run the safety checks first.
   2. Read `docs/progress.md` and `git status` to see what exists.
   3. Start a fresh `pstack:poteto-agent` (Opus). Give it the step 4 brief: `docs/progress.md` plus this file. Tell it to continue from the current files, not to restart.
   4. Tell it how many live sessions remain.

## Safety checks (every wake)

- Stop the test servers: `pgrep -fl 'wsproxy|spa.py'`. If either runs and no subagent is active, run `pkill -f wsproxy.cjs; pkill -f spa.py`.
- `~/.paseo-flows/dry-run` must exist when no live test is running. If it is missing, run `touch ~/.paseo-flows/dry-run && paseo plugin reload paseo-flows`.
- Archive any non-archived agent in a `/tmp/flows-*` scratch workspace that no running subagent owns.
- Never message Felipe's real chats. Never edit `~/.paseo` config. Never push.

## After step 4

The defaults below are the recommendations. Felipe's answers replace them (see the "Night run answers" row in `docs/progress.md`).

### Felipe's answers (2026-12-14, before the night run)

1. **After the narrowed step 4:** continue the handoff's step 4 on fakes only:
   - Run the C walkthrough under a fake clock.
   - Restart the runner mid-wait.
   - Check that stale permissions, lost leases, unknown submissions and failed data checks block release actions.
   - Test heartbeat expiry and cleanup on every terminal path.
   - Write a recovery runbook in `docs/runbook.md`.
2. **Remote jobs:** build the simulator and the read-only path only. List each missing contract in `docs/progress.md`. Never infer production commands.
3. **Codex:** 1 extra small Codex session is allowed for the two-provider check. This makes 4 Haiku and 1 Codex in total.
4. **Commits:** the main chat makes local commits on branch `paseo-flows/prototype-a-html` at each green milestone (typecheck clean, all tests pass). Never push. Never commit `.DS_Store`, databases or files with secrets. Subagents never commit.
5. **Stop point:** if time remains, start step 5 (Arena and Interrogate) on fakes only, with no live sessions. Stop before any live session in step 5, then report.

## Progress (main chat updates this section)

- Step 4 is done and committed (`c3d3e64`).
- Step 4b is done and committed (`0f2015b`): C on fakes, stop rules, remote job simulator and runbook.
- **Step 5 on fakes is running.** If it died, start a fresh agent with the step 5 brief:
  - Scope: Arena and Interrogate as compositions of the existing primitives, on fakes only.
  - Tell the agent to continue from the current files and the review-log lines in `docs/progress.md`.
  - Done marker: `prototypes/screenshots/step5-results.json` has every check passed, and `docs/progress.md` has a "Step 5 · fakes" row.
- When step 5 is done:
  1. Review the work.
  2. Commit it locally.
  3. Delete the heartbeat.
  4. Report to Felipe with `mcp__paseo__render_ui`. Include the open decisions:
     - the stale-permission reading
     - the 6 remote job questions (`docs/remote-job-contract.md`)
     - approval for the step 5 live test
