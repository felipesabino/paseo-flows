# Step 1 · host capability matrix

Date: 2026-12-14. Pinned versions: Paseo app and daemon 0.21.3, `@getpaseo/plugin` 0.21.3, plugin Node v24.23.0, pstack 0.15.50. API names come from the installed `.d.ts` files (see `docs/step1-sdk-map.md`), not from the design.

Probe code: `plugin/server/probe.ts`. Probe results: `/tmp/paseo-flows-probe/result-*.json`. To run a probe, write `{"kind": "..."}` to `/tmp/paseo-flows-probe/request.json`. A hook must have started the probe first; run `paseo terminal create` to fire one.

The probe is off by default; it runs only with `PASEO_FLOWS_PROBE=1` in the plugin environment.

Live sessions used: 5 of 5 authorized (4 Claude `claude-haiku-5-5`, 1 Codex `gpt-6-luna`). All archived. The scratch project `/tmp/paseo-flows-probe` and its 3 workspaces are deleted. No trigger terminals remain.

## Matrix

| # | Capability | Verdict | Evidence or reason |
|---|---|---|---|
| 1 | Plugin installs from this repo and runs | Proven | `paseo plugin ls`: `paseo-flows running`. |
| 2 | Sidebar row, screen and typed RPC | Proven | Felipe saw them in the desktop app. `tests/plugin-client-walkthrough.cjs` checks 1 and 5 pass in the real web client. |
| 3 | `/flow` slash command gives the origin agent ID and workspace | Proven | Felipe ran `/flow` in a chat and saw the origin agent ID. Check 6 proves `openScreen` params: they travel as `?param.<key>=` in the route. |
| 4 | Selected chat message | Unavailable | No API. Fallback per handoff: the origin agent submits a structured plan, or the user picks a saved brief. |
| 5 | Graph drawing | Proven | Positioned Views with rotated 2 px Views for edges render in the desktop app (Felipe) and the web client (check 3, `prototypes/screenshots/step1-client-1440-graph.png`). No SVG needed. |
| 6 | Keyboard focus on cards | Proven | Tab moves card to card (Felipe; check 4). |
| 7 | Compact layout (phones, narrow windows) | Proven | The narrow window shows the list (Felipe; check 8 at 390 px). Native iOS/Android not seen. |
| 8 | Provider discovery | Proven | `providers.listAvailable`: claude, codex and antigravity available. |
| 9 | Explicit model choice | Proven | `config.provider: "claude/claude-haiku-5-5"` ran Haiku. `runtimeInfo.model` confirms it. |
| 10 | Create an independent agent | Proven | `agents.create` returned in 167 ms (Claude) and 616 ms (Codex). |
| 11 | Targeted follow-up in the same session | Proven | `run()` on the same handle answered "PING2". Agent ID unchanged. |
| 12 | Message to a busy agent | Proven, with a gap | `send(..., {activeTurnBehavior: "queue"})` is accepted while running. After `reload()` interrupted the turn, the queued message had not run 3 s later; the agent was then archived. Seen once, with `reload()` only. `handle.queue` has `list`, `withdraw`, `promote` and `subscribe`, so the engine can inspect and reconcile the queue. |
| 13 | Cancel or interrupt | Partial | No `cancel` on the plugin API. `handle.reload()` interrupted the turn in 653 ms. Status went to idle. |
| 14 | Read results | Proven | `waitForFinish` returns `lastMessage`. `timeline.refetch` returns user and assistant entries with message IDs. |
| 15 | Event correlation | Proven | `agent.turn.after` fired with `turnId` and `outcome: completed` for a tagged agent. |
| 16 | Tag agents with a flow ID | Proven | `metadata: {"flow.id": ...}` at create. `agents.list({filter: {includeBackground: true, includeArchived: true}})` found all 4 by metadata. Without `includeBackground`, background agents are hidden. |
| 17a | Plugin process restart mid-turn | Proven | Plugin reloaded mid-turn. The agent kept running. The new process reattached by ID and read "…150 DONE". |
| 17b | Client disconnect, daemon restart, no duplicate launch (`idempotencyKey`) | Untested | Step 2 tests these with fakes; step 3 live. |
| 18 | Background agents | Proven | `background: true` keeps probe agents out of the user's lists and notifications. |
| 19 | Usage and cost | Proven, **changes an approved screen** | `lastUsage` gives tokens for both. Claude also reports `totalCostUsd`, Codex does not. `providers.listUsage()` shows both accounts are subscriptions (Claude plan "Max 5x", Codex plan "plus") with usage windows (% of 5 h and weekly). The A and B screens show $ for Codex; that is wrong here. Change: every seat shows tokens and model time; the flow shows plan-window use from `listUsage`; $ appears only if the host reports an API-billed account. `totalCostUsd` is never shown for a subscription. |
| 20 | Permissions | Proven | Session 5 (Haiku, "Always Ask"): Write needed approval. `waitForFinish` returned `status: "permission"` with tool name, file path and input. `respondToPermission` deny reached the agent; no file was written. |
| 21 | Server access to `paseo` at startup | Unavailable | The server entry gets `paseo` only inside an RPC handler or a hook. A `paseo` captured from a hook still worked after the hook returned (all probes ran this way), but the docs say "Keep remote calls inside the handler or lifecycle scope that owns them". No startup hook found in the docs read (reference.md after ~80k chars was summarized only). See risk R1. |
| 22 | Paseo heartbeats and schedules from a plugin | Unavailable | Not on the plugin `paseo` API. Use server timers. Long-lived `setInterval` ran for the whole session. |
| 23 | Persistence | Proven (import only) | `node:sqlite` can be imported in the plugin process (Node 24). `registerSettings` exists for config. |
| 24 | Notifications | API exists, untested | `server.notifications.send`, returns `sent`, `suppressed`, `deduplicated` or `rate_limited`. |
| 25 | Origin submits a plan through an agent tool | API exists, untested | `defineAgentTool` via `agent.open.before`. Not tested live: adding that hook reopens every open agent before its next prompt. |
| 27 | Open the native conversation from a plugin screen | Partial | The screen prop `navigation.openAgent` exists in the web client (button shown) but Felipe did not see it in the desktop app. Fallback that works in both: embed `<AgentChat agentId>` (check 7). |
| 26 | Automated checks of the real client UI | Proven | With Felipe's approval: a test-only proxy on 127.0.0.1:8798 rewrites Origin; the app bundle is served on 127.0.0.1:8799. 9 of 9 checks pass. Both stop after each run. |

## Risks

- **R1 · no `paseo` at startup.** After a daemon restart, waits and checks cannot resume until some hook or RPC fires. The capture works today but is undocumented and may break. Options: (a) resume on the first hook or RPC, (b) make external checks need no `paseo` (they call CI and lock adapters directly) and use `paseo` only for agent work inside hooks and RPCs, (c) ask Paseo maintainers for a startup context. Recommended: (b), with (a) for agent wakes.
- **R2 · queued message after interrupt.** Seen once with `reload()`. Treat queue delivery as uncertain; reconcile with `handle.queue.list` and the timeline.
- **R3 · graph on phones.** Seen in the desktop app and the web client. Not seen in the iOS or Android app.
