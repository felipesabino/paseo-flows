# Step 1: Paseo SDK 0.21.3 API map

Sources (read-only). `P` = `plugin/node_modules/@getpaseo/plugin/dist`, `C` = `plugin/node_modules/@getpaseo/client/dist`, `PR` = `plugin/node_modules/@getpaseo/protocol/dist`.
Signatures are copied from the .d.ts files. Client import allow-list comes from the paseo-plugin skill (`~/.claude/skills/paseo-plugin/SKILL.md:774`), not from a .d.ts.

## 1. Client registrations (`PluginClientContext`, P/client/contracts.d.ts:281-357)
Entry: `PluginClientContribution = (client: PluginClientContext) => PluginCleanup` (:358).

| Item | Verdict | API (file:line) | Props / limit |
|---|---|---|---|
| Screen | EXISTS | `addScreen(contribution: PluginScreenContribution<PluginText>): PluginCleanup` (:291). `{id, title: Text \| (params)=>Text, Component: ComponentType<PluginScreenProps>}` (:419) | `PluginScreenProps` = `PluginHostProps` + `{navigation?, params: Record<string,string>, openScreen(input)}` (:67). Params are strings only (URL). |
| Sidebar header item | EXISTS | `addSidebarHeaderItem(c: PluginSidebarItemContribution<PluginText>)` (:293) | Props `{theme, host, layout, currentScreen, openScreen, openPopover(Content)}` (:101). |
| Sidebar footer item | EXISTS | `addSidebarFooterItem(...)` (:294) | Same props as header item. |
| Sidebar view | EXISTS | `addSidebarView(c: PluginSidebarViewContribution)` (:292); props `{theme, layout, active:{workspace,agent}, navigation:{openWorkspace,openAgent,openTerminal,openProject}, dismiss()}` (:114) | Gives active workspace/agent refs. |
| Workspace panel | EXISTS | `addWorkspacePanel<Schema>(c: PluginWorkspacePanelContribution<PluginText, Schema>)` (:319) | Props `PluginPanelProps<Params>`: `{theme, host, layout, navigation?, workspaceId, params, revision, tab, openScreen}` (:220). `tab: {id, setModified, setTitle, state, setState(JsonValue)}` (:195). Params flat string/number only. |
| Agent panel | EXISTS | `addAgentPanel<Schema>(c: PluginAgentPanelContribution<PluginText, Schema>)` (:304) | Same props; `params.agentId` always set (:234). |
| Slash command | EXISTS | `addSlashCommand(c: PluginClientSlashCommandContribution<PluginText>)` (:329). `{name, description, argumentHint, context:"workspace"\|"agent", onSubmit(ctx & {args: string})}` (:536) | Only `workspace` or `agent` context; no global. `args` is the raw string. |
| Command center item | EXISTS | `addCommandCenterItem(c: PluginCommandCenterItemContribution<PluginText> \| PluginCommandCenterActionItem)` (:328); `onSelect(ctx)` for global/workspace/agent (:521) | Also `addAction`/`addKeybinding` (:325-327). |
| Header button | EXISTS | `addHeaderButton(c: PluginHeaderButtonContribution<PluginText>): PluginButtonRegistration` (:330). `{id, workspaceId, button: PluginButton}` (P/client/buttons.d.ts:55) | Per workspace, not global. Behavior is `action`, `menu` or `popover` (:18). Registration has `update()`/`remove()`. |
| Other surfaces | EXISTS | `addComposerPill` (:331), `addComposerPillItem` (:332), `addChatFooterItem` (:338), `addWorkspaceRowBadgeItem` (:309), `addComposerItem` (:334), `addNewWorkspaceItem` (:335), `addSettingsScreen` (:290), `addTimelineRenderer` (:340), `addTimelineTransformer` (:339), `onNotificationOpen` (:341) | `addChatFooterItem` props `{agentId, openScreen, ...host}` (:436). |

Every command context carries `PluginCommandCapabilities` (:472): `paseo: PluginPaseoApi`, `rpc(contract, input)`, `openScreen(input)`, `composers(selector)`, `openSettings(id)`.
`PluginHostProps` (:17): `{theme: PluginTheme; host: {id,label}; layout: {compact: boolean; platform: "ios"|"android"|"web"}}`.

## 2. Drawing primitives (P/client/ui.d.ts)
Verdict: PARTIAL. There is no SVG, canvas or graph component. The escape hatch is `HtmlFrame`.

Every export of `@getpaseo/plugin/client/ui`:
`Icon`, `ProviderIcon`, `ProjectIcon`, `Modal`, `useToast`, `StreamedText`, `Shortcut`, `ScrollView`, `FlatList`, `copyText`, `TextInput`, `SettingsGroup`, `SettingsSection`, `SettingsCard`, `SettingsRow`, `SettingsSwitch`, `SettingsSelect`, `SettingsInput`, `SettingsAction`, `ExternalLink`, `SidebarRow`, `SidebarSeparator`, `WorkspaceRowBadge`, `ComposerPill`, `Loading`, `DocumentFrame`, `HtmlFrame`, `Markdown`, `AgentChat`, `Toggle`, `Select`, `Action`, `Combobox` (ui.d.ts:42-369; `Icon` :42, `HtmlFrame` :277, `AgentChat` :304).
Bare `View`/`Text`/`Pressable`/`StyleSheet`: import from `react-native` (allowed; ui.d.ts imports its types from it).

- `HtmlFrame: ForwardRefExoticComponent<HtmlFrameProps & RefAttributes<HtmlFrameHandle>>` (:277). Props `{html, csp?, autoHeight?, height?, fill?, scrollEnabled?, active?, onContentHeight, onMessage(message: unknown), onError, onLoad}` (:240). Handle `postMessage(message)` (:213). Isolated sandbox: no storage, cookies or navigation, network only to `csp` origins, 4 MB per message. Inline `<svg>` or `<canvas>` or a JS graph lib works inside it. A lib must be inlined, or its origin added to `csp.resourceDomains`.
- `react-native-svg`: NOT importable. The allow-list is `@getpaseo/plugin`, `/client`, `/client/ui`, `react`, `react-native`, `@tanstack/react-query`, `zod` (skill SKILL.md:774). `react-native` has no SVG. Raw DOM tags are banned (SKILL.md:189).
- Icons accept `{ svg: string }` (icons.d.ts:7); small and validated by `findSvgIconProblem`. Not a drawing API.

## 3. Selected message / focused agent / origin agent (client)
| Need | Verdict | API |
|---|---|---|
| Selected chat message | NOT FOUND | No selection API anywhere in P/client. `Markdown` has its own selection, not exposed. |
| Focused agent | EXISTS | `useComposers(selector: PluginComposerSelector): readonly PluginComposer[]` with `{ focused: true }` (composer.d.ts:82,103); `client.composers(selector)` (contracts.d.ts:477). Empty when no agent is focused. |
| Origin agent of a slash command or command item | EXISTS | `PluginAgentCommandContext.agent: PluginAgentSnapshot`, `.workspace` (contracts.d.ts:493). |
| Sidebar active agent | EXISTS | `PluginSidebarViewProps.active.agent: AgentRef \| null` (:114). |
| Agent in a pill/footer/panel | EXISTS | `agentId` prop (:84, :436) or `params.agentId` (:234). |
| Composer contents | EXISTS | `PluginComposer {context, prompt, attachments, agent:{provider,model,mode,thinking,options,metadata}, setPrompt, insertText, focus, setMetadata...}` (composer.d.ts:23). `useComposer()` (:77) inside `addComposerItem`. |
| Entity state hooks | EXISTS | `useAgent(ref \| id, selector?)`, `useWorkspace`, `useAgents(query?)`, `useWorkspaces`, `useProject(s)`, `useTerminal(s)` (client-state.d.ts:27-78). `PluginAgentSnapshot` has `status: "initializing"\|"idle"\|"running"\|"error"\|"closed"`, `requiresAttention`, `attentionReason`, `parentAgentId`, `title`, `cwd`, `model` (contracts.d.ts:78-103). |

## 4. AgentChat and openAgent
- EXISTS: `AgentChat: ComponentType<AgentChatProps>` (ui.d.ts:304). `AgentChatProps {agentId: string; hostId?: string; composer?: false | {controls?: "all"|"none"; placeholder?: string}; testID?}` (:292). Fills its parent. "Undefined in apps older than this API", so guard it.
- EXISTS: `PluginHostNavigationActions.openAgent(input: {agentId: string; serverId?: string; focusHost?: boolean}): void` (contracts.d.ts:28-34). It is `props.navigation?.openAgent`, optional on older hosts. Also `openWorkspace`. In a sidebar view use `navigation.openAgent(ref: AgentRef)` (:120).
- Also: `usePaseo().agents.ref(...)` returns a handle; `workspaceLayout.open({panelId, params:{agentId}})` opens an agent panel.

## 5. RPC and subscriptions
- `defineRpc<I,O>(definition: {name; input: I; output: O}): PluginRpcContract<I,O>` (P/rpc.d.ts:19).
- `defineSubscription<I,E>(definition: {name; input: I; event: E}): PluginSubscriptionContract<I,E>` (rpc.d.ts:33). Shared helpers: import from `@getpaseo/plugin`.
- Client: `useRpc(contract): (input) => Promise<output>` (client/rpc-context.d.ts:15). `client.rpc(contract, input)` (contracts.d.ts:474).
- Client: `useSubscription(contract, input, onEvent): PluginSubscriptionState` (rpc-context.d.ts:32). State is `connecting | live | closed | error` (:16). It re-subscribes when `input` changes by shallow compare.
- Client: `client.subscribe(contract, input, onEvent, options?)` (contracts.d.ts:356). "Paseo re-subscribes after a reconnect." Options `{signal, onClosed}` (rpc.d.ts:48).
- Server: `server.handle(contract, handler)`, RPC overload `handler(input, context: PluginHandlerContext {paseo}) => output | Promise` (server/contracts.d.ts:53). Subscription overload `handler(input, context: PluginSubscriptionContext {paseo, push(event): Promise<void>, signal})` (:52, :15). Return a cleanup fn to stay open (:43-50).
- Limits: events are JSON, or a `Uint8Array` binary frame. Zod 4.6.7 pinned.

## 6. Server `paseo` (PaseoApi, C/index.d.ts:541)
`PaseoApi {hosts, dispose, observeEvents, terminals, workspaces, projects, agents, providers, config}`. Server contexts receive it as `context.paseo`, hooks as `PluginHookContext.paseo` (lifecycle.d.ts:5).

| Capability | Verdict | API (C/index.d.ts) |
|---|---|---|
| List providers | EXISTS | `providers.listAvailable(options?)` (:506), `providers.snapshot(options?)` (:509), `providers.waitForReady` (:511) |
| List models per provider | EXISTS | `providers.listModels(provider: PaseoAgentProvider, options?: {cwd?, requestId?}): Promise<PaseoProviderModelsResult>` (:493); also `listModes` (:494), `listControls` (:499) |
| Create agent | EXISTS | `agents.create(options: PaseoAgentCreateOptions): Promise<PaseoAgentHandle>` (:448). Options: `config: {provider: string /* "provider/model" */, modeId?, thinkingOptionId?, options?, systemPrompt?, toolPolicy?, mcpServers?}`, `cwd`, `parent?`, `title?`, `env?`, `prompt?`, `outputSchema?`, `images?`, `attachments?`, `git?`, `worktree?`, `autoArchive?`, `background?`, `labels?: Record<string,string>`, `metadata?: JsonValue map`, `idempotencyKey?`, `agentId?`, `onEvent?` (:199-226). |
| Create in workspace | EXISTS | `workspaces.ref(id).agents.create(options: Omit<PaseoAgentCreateOptions,"cwd">)` (:122-124) |
| Mode / permissions | PARTIAL | `config.modeId` and `toolPolicy` at create. No separate "permissions" field. Mode comes from `providers.listModes`. Mid-run: no `setMode` on the handle. |
| Follow-up | EXISTS | `AgentHandle.send(text: string, options?: PaseoAgentSendOptions): Promise<void>` (:411). `SendMessageOptions.activeTurnBehavior?: "interrupt"\|"steer"\|"queue"` (C/daemon-client-core.d.ts:229-238; PR/messages.d.ts:1427). Agent senders default to `queue`, others to `interrupt`. |
| Run and wait | EXISTS | `run(text, options?: {…, timeoutMs}): Promise<WaitForFinishResult>` (:422); `waitForFinish(timeoutMs?)` (:424). Result `{status: "idle"\|"error"\|"permission"\|"timeout"; final: AgentSnapshotPayload\|null; error: string\|null; lastMessage: string\|null}` (core.d.ts:703). |
| Status | EXISTS | handle `status`, `activeTurn: {turnId, startedAt}`, `pendingPermissions`, `lastError`, `lastUsage`, `current()`, `refresh()` (:380-402). |
| Result / timeline | EXISTS | `timeline.refetch({direction?, cursor?, limit?, projection?, wholeTurns?})` (:307); `timeline.append(item)` (:298); `timeline.subscribe(handler)` live only (:318). |
| Cancel / interrupt | PARTIAL | No `cancel` on `PaseoAgentHandle` or `PaseoApi`. `DaemonClient.cancelAgent(agentId): Promise<void>` exists (core.d.ts:1286) but is not on `PaseoApi`. Workarounds: `send(text, {activeTurnBehavior:"interrupt"})`, `handle.reload()` ("Interrupts a running turn", :408). |
| Archive | EXISTS | `agentHandle.archive(): Promise<{archivedAt}>` (:433); `workspaces.archive(...)` (:173); `workspaceHandle.archive()` (:149). |
| Subscribe to agent events | EXISTS | `agents.subscribe(handler: (update: PaseoAgentUpdate) => void): () => void` (:453, SDK-local listener); `handle.subscribe(handler)` (:437); `agents.list({subscribe: {}})` returns an `OwnedSubscription`; `observeEvents(events: SessionEventSubscription[], {signal, notifications})` (:544) with `agent_attention_required`, `agent_permission_request`, `agent_permission_resolved`, `activity_log`... (PR/messages.js:3292). |
| Permissions | EXISTS | `handle.respondToPermission({requestId, response})` (:412) |
| Metadata tag | EXISTS | `handle.setMetadata(patch: Record<string, JsonValue>)` (:420); workspace too (:134). "Needs a host with `entityMetadata`." |
| Workspaces / worktrees | EXISTS | `workspaces.create(options: PaseoWorkspaceCreateOptions): Promise<PaseoWorkspaceHandle>` (:172), where `PaseoWorkspaceCreateOptions = Omit<WorkspaceCreateRequest, ...> & {agent?, onEvent?}` (:99). `workspaces.open(cwd)` (:171). Worktree fields live in `WorkspaceCreateRequest` (PR/messages). Client: `projects.ref(ref).createWorkspace(input?)` (P/client/reference-api.d.ts:9). |

## 7. Heartbeats, schedules, timers, persistence, notifications
- Heartbeats and schedules: NOT FOUND in `PaseoApi`. `scheduleCreate(options: CreateScheduleOptions)` exists only on `DaemonClient` (C/daemon-client-core.d.ts:1808; list/inspect/pause/delete at :445-470), which plugins do not receive. Nothing in P/ mentions them. Use a server-side `setInterval` or `setTimeout`.
- Timers: EXISTS (plain Node). The plugin server is a daemon subprocess (SKILL.md:137-138). Server code may import `node:` modules, and client code may not (SKILL.md:141-143). The SDK has no timer API.
- Persistence:
  - EXISTS `registerSettings<Schema>(definition: SettingsDefinition<Schema>): PluginSettings<Schema>` (P/server/contracts.d.ts:39). `defineSettings({id, scope: "host"|"device", version, schema, migrate?})` (P/settings.d.ts:11). Settings API: `read()`, `subscribe()`. Client side: `useSettings(definition)` (client/index.d.ts:19). Revisioned whole-document saves. Meant for config, not a run log.
  - EXISTS (not typed in the SDK) plain `node:fs` or `node:sqlite` in the server process. Paths and sandboxing are unverified (see Gaps).
  - EXISTS `setMetadata` on agents and workspaces (JSON). `PluginTab.setState(JsonValue)` for per-tab UI state (contracts.d.ts:208).
- Notifications: EXISTS `PluginServerContext.notifications: PluginNotifications` (server/contracts.d.ts:58). `send(input: {title; body; key?; open?: {type:"agent"|"workspace"|"screen"}; data?}): Promise<{status: "sent"\|"suppressed"\|"deduplicated"\|"rate_limited"}>` (server/notifications.d.ts:13-40). Also on `AgentToolContext` (agent-tools.d.ts:8). A `key` is deduplicated for 60 s. Suppressed when the user is focused.

## 8. Hooks (`server.addHook(name, handler)`, P/server/lifecycle.d.ts:270)
`addHook<Name extends keyof PluginHooks>(name, handler: (payload, context: {paseo, signal}) => Promise<Result|void>)`.
- `agent.turn.after`: EXISTS. Payload `{agent: PluginHookAgent; turnId: string | null; outcome: PluginTurnOutcome}` (:173-183). Outcome is `{kind:"completed"} | {kind:"failed", error:{message, code?}} | {kind:"canceled", reason}` (:156). No output text in the payload. Read it with `paseo.agents.ref(agent.id).timeline.refetch({direction:"tail", limit:1, wholeTurns:true})` and filter entries by `turnId` (doc at :177-181). Empty if a newer turn began or `turnId` is null. Non-blocking (`waits:false`, :313). Also `agent.turn.before` `{agent, turnId}` (:169).
- `agent.permission.before`: EXISTS. `{agent, request: AgentPermissionRequest}` (:184). Request has `{id, provider, name, kind, title?, description?, input?, detail?, actions?}` (PR/agent-types.d.ts:476). `agent.permission.after` has `{agent, requestId, resolution}` (:188). Both are observe-only (`waits:false`). Answer with `handle.respondToPermission`.
- `agent.create.before`: EXISTS. Request `{config: AgentSessionConfig; env?; metadata?: Record<string, JsonValue>; readonly workspaceId}`. Return the object with changed `metadata` to tag the agent (:212-218, result type :232). It can also edit `config` and `env`. Waits.
- `PluginHookAgent {id, workspaceId, parentAgentId, provider, cwd, title, background, metadata}` (:108). Hooks fire for every agent, so filter by `metadata["flow.id"]` (the key name is ours to choose).
- Others: `agent.create.after`, `agent.close.after`, `agent.archive.after`, `workspace.create.before|after`, `workspace.archive.after`, `agent.open.before` (can add `tools`, `appendSystemPrompt`, `mcpServers`, `env`, :130-155), `terminal.create.before`, `command.run.before`, `worktree.create.before|after`.

## 9. Agent tools (P/server/agent-tools.d.ts)
```ts
export declare function defineAgentTool<Input extends z.ZodType>(tool: {
    name: string; title?: string; description: string; input: Input;
    execute(input: z.output<Input>, context: AgentToolContext): AgentToolResult | Promise<AgentToolResult>;
}): AgentToolDefinition;
interface AgentToolContext { agent: PluginHookAgent; paseo: PaseoApi; notifications: PluginNotifications; signal: AbortSignal }
interface AgentToolResult { text?: string; structuredContent?: unknown; isError?: boolean }
```
Verdict: EXISTS. Tools attach through the `agent.open.before` hook by pushing onto `request.tools: AgentToolDefinition[]` (lifecycle.d.ts:146). `PluginSessionOpenRequest.capabilities.tools` says whether the provider delivers them (:122). The tool's Zod `input` is the structured plan schema. `context.agent.id` is the origin agent and `context.agent.metadata` carries any flow tag. Limit: attach per session open, and a provider without `capabilities.tools` ignores it. `appendSystemPrompt` (:145) can tell the agent to call it.

## 10. Correlation IDs and connection signals
- Turn IDs: EXISTS. `turnId` on `agent.turn.before|after` (lifecycle.d.ts:170,175); `activeTurn: {turnId, startedAt}` on the agent snapshot (PR/messages.d.ts:795) and handle (`activeTurn`, C/index.d.ts:386). Timeline entries carry `turnId` (per the doc at lifecycle.d.ts:177-181). `turnId` can be `null`.
- Agent IDs: EXISTS everywhere. Also `AgentRef {kind, key, hostId, id}` (refs.d.ts:9) and `AgentAddress` (index.d.ts:3). `parentAgentId` links worker to origin. `create({parent})` sets it (:205).
- Message correlation: `clientMessageId` on create (:209); `SendMessageOptions.messageId` and `AgentMessageReceipt.messageId` for queued sends (core.d.ts:221,231).
- Client disconnect or reconnect:
  - PARTIAL. `useHosts(): readonly PluginHostSummary[]` with `status: "idle"|"connecting"|"online"|"offline"|"error"` (client/index.d.ts:34-40).
  - `useSubscription` state `closed | error` (rpc-context.d.ts:16). `client.subscribe` re-subscribes on reconnect by itself.
  - Per-agent timeline `subscription_restored` event, "History may have been missed; use refetch()" (C/index.d.ts:284-289, :310-317).
  - `ConnectionState` / `subscribeConnectionStatus` exist only on `DaemonClient`/`PaseoClient` (core.d.ts:935), not on the plugin `PaseoApi`.
- Server side of a disconnect: the subscription `signal` aborts when the subscriber releases or disconnects (server/contracts.d.ts:22).

## Gaps (needed by the handoff, not provided by the SDK)
1. Graph, SVG or canvas drawing in the client. Only `HtmlFrame` (sandboxed, message-passing). `react-native-svg` is not importable.
2. Selected chat message. No API at all. Focused agent and origin agent exist.
3. Daemon-backed schedules and heartbeats from plugin code. Use server `setInterval` and persist state yourself. This is lost if the plugin subprocess restarts.
4. Cancel or interrupt on `PaseoApi` / `PaseoAgentHandle`. Only the `send(..., {activeTurnBehavior: "interrupt"})` and `reload()` workarounds. `cancelAgent` is on `DaemonClient` only.
5. Setting an agent's mode after creation (the handle has no `setMode`; `setOptions` may cover provider options).
6. A typed durable store beyond `registerSettings` (whole-document, revisioned). Free-form storage means `node:fs`. Its allowed paths and subprocess sandboxing are not stated in the .d.ts files. Check at runtime.
7. A turn result in the `agent.turn.after` payload. It must be refetched from the timeline, and the read can come back empty (race with a newer turn).
8. A global header button. Header buttons are bound to a `workspaceId`.
9. A client-visible connection-state signal for the plugin `paseo` (only `useHosts().status` and subscription closed states).
10. Slash commands outside an agent or workspace context. No `global` context.
