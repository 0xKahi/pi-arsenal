# Design

## Context

See `proposal.md` for motivation and scope.

Currently in `src/extensions/p2p-council/p2p-council.extension.ts`:
- `p2p_chat`, `p2p_ls`, and `p2p_council` are registered unconditionally at extension load with default `direct` exposure (so restored transcripts keep their TUI renderers before `session_start` reads config).
- Availability is controlled solely via `pi.setActiveTools(...)` in `session_start` and modal connection callbacks.
- Pi's tool exposure model (`direct`, `codemode`, `deferred`, `hidden`) treats `codemode` and `deferred` tools as callable from scripts *even when inactive*, meaning `setActiveTools()` alone cannot hide a `codemode` tool when `p2p_council.enabled` is `false`. Re-registering a tool with `exposure: "hidden"` withdraws it while preserving its renderer for restored history.
- External harnesses (Claude, Gemini, Codex) do not use Pi's extension tools; they talk to `src/extensions/p2p-council/council-mcp-server.ts` over Streamable HTTP MCP.

## Goals / Non-Goals

**Goals:**
- Reduce idle and worker context overhead by moving council management and member listing into a `codemode`-only `p2p_council` namespace (1 line in `<codemode>`, 0 declared tool schemas).
- Enable programmatic, agent-driven council creation via `p2p_council__create` without requiring human `/p2p-council` interaction.
- Enforce strict exposure gating across `disabled`, `enabled + disconnected`, and `enabled + connected` states using Pi's `exposure` property (`hidden` / `codemode` / `direct`).
- Keep `p2p_chat` directly callable with its live TUI renderer and anti-polling guidelines whenever connected, and completely hidden otherwise.
- Preserve TUI rendering for restored transcripts containing legacy `p2p_ls` or `p2p_council` calls.

**Non-Goals:**
- Adding `join`, `leave`, or `handoff` tools in this change (the namespace structure is designed so `handoff` can be added later with zero schema churn on existing tools).
- Changing external harness MCP tools in `council-mcp-server.ts` (Claude, Gemini, and Codex continue to use `p2p_ls` and `p2p_chat`).
- Changing the `/p2p-council` interactive modal UX or status widget.

## Decisions

### 1. Focused `p2p_council` codemode namespace vs. single action-union tool
- **Decision**: Register four focused tools under a shared `p2p_council` namespace (`namespace: { name: 'p2p_council', description: '...', instructions: '...' }`):
  - `p2p_council__create` (`tools.p2p_council.create`)
  - `p2p_council__ls` (`tools.p2p_council.ls`)
  - `p2p_council__add` (`tools.p2p_council.add`)
  - `p2p_council__kick` (`tools.p2p_council.kick`)
- **Rationale**: Pi renders the entire namespace as a single line in `<codemode>` regardless of how many tools live inside it. Each tool gets a tight, exact TypeBox input and output schema (no optional-field union soup), `api("p2p_council")` returns compact TypeScript signatures for all four at once, and future tools like `p2p_council__handoff` plug in cleanly without mutating existing schemas.
- **Alternative considered**: Keeping a single `p2p_council({ action: "create" | "ls" | "add" | "kick", ... })` tool. Rejected because `create`, `ls`, `add`, and `kick` have disjoint inputs and outputs, which degrades TypeScript signatures in `api()` and grows worse once `handoff` is added.

### 2. Three-state exposure lifecycle using re-registration (`hidden` / `codemode` / `direct`)
- **Decision**:
  - At extension load (before config is known), register `p2p_chat`, all `p2p_council__*` tools, and legacy `p2p_ls` / `p2p_council` with `exposure: "hidden"`.
  - Provide a single reconciliation helper (`syncP2pToolExposures(pi, { enabled, connected, hasMux })`) invoked on `session_start`, modal connect/disconnect, CLI auto-join, and `p2p_council__create`:
    - `enabled === false`: all p2p tools remain `exposure: "hidden"` (and stripped from active tools).
    - `enabled === true, connected === false`: `p2p_chat` is `exposure: "hidden"` (stripped from active tools); `p2p_council__create` and `p2p_council__ls` are `exposure: "codemode"`; `p2p_council__add` and `p2p_council__kick` are `exposure: "codemode"` iff `hasMux`, else `exposure: "hidden"`.
    - `enabled === true, connected === true`: `p2p_chat` is re-registered with `exposure: "direct"` and added to active tools; `p2p_council__*` exposures stay as above.
    - Legacy `p2p_ls` and `p2p_council` stay `exposure: "hidden"` permanently (only for restored-history rendering).
- **Rationale**: In Pi, `setActiveTools()` does not prevent `codemode` scripts from calling `codemode`-exposed tools. Re-registering with `exposure: "hidden"` is Pi's documented mechanism to withdraw tools while keeping their renderers resolvable.
- **Alternative considered**: Leaving `p2p_chat` as `exposure: "deferred"` when connected. Rejected because `p2p_chat`'s schema is small (~150 tokens), direct exposure preserves its live TUI spinner/tree renderer, avoids an extra `tool_search` turn for async `wait: false` replies, and keeps the anti-polling `promptGuidelines` in the system prompt.

### 3. Programmatic `p2p_council__create` with generated lobby names only
- **Decision**: `p2p_council__create` accepts `{ memberName?: string, role?: string }` (all optional; no council name parameter). It:
  1. Rejects with a non-throwing error (`already_connected`) if `state.isConnected()` is already `true` (avoiding `state.createCouncil()`'s internal `stopPriorConnection()` silently dropping an active council).
  2. Generates an unused 6-hex-char lobby name using a shared helper extracted from `modal/create-council-layer.ts` (`generateFreeCouncilName(state)`).
  3. Auto-detects `detectTerminalMux()` (`mux`, `paneId`) and passes `{ memberName, memberRole: role, mux, paneId }` to `state.createCouncil(name, options)`.
  4. Calls the extension's `onConnected` / `syncP2pToolExposures` callback immediately upon success so `p2p_chat` becomes `direct` and active on the next turn.
  5. Returns structured output `{ ok: true, councilName, memberName, role }`.
- **Rationale**: Eliminates name-collision guesswork for agents, keeps `create({})` zero-argument ergonomic, and matches the modal's existing automatic lobby name behavior.

### 4. Preserving restored-history renderers for legacy `p2p_ls` and `p2p_council`
- **Decision**: Keep lightweight hidden tool registrations (or `pi.registerToolRenderer` if preferred, falling back to `exposure: "hidden"` tool definitions so tests and older Pi runtimes remain consistent) for `p2p_ls` and `p2p_council` delegating to the existing `P2pLsResultComponent` and `P2pCouncilResultComponent` renderers.
- **Rationale**: Sessions persisted before this overhaul contain `p2p_ls` and `p2p_council` tool calls; keeping their renderers registered under `exposure: "hidden"` ensures zero rendering regressions and zero prompt/codemode exposure.

## Risks / Trade-offs

- **[Sessions with `codemode` disabled cannot invoke `p2p_council__*`]** -> Expected trade-off for `codemode`-only exposure; humans can still manage councils via `/p2p-council`, and `p2p_chat` remains `direct` once connected.
- **[Nested `codemode` calls don't render top-level custom TUI components]** -> `p2p_council__*` results appear inside the `codemode` tool block rather than standalone tree blocks, while `p2p_chat` keeps its live top-level TUI component and restored history keeps legacy renderers.
- **[Re-registering tools on state transitions in test doubles]** -> Existing extension tests mock `pi.registerTool` / `pi.getActiveTools` / `pi.setActiveTools`; test harnesses will need to track re-registrations by tool name (matching Pi's real `registerTool` replacement semantics).
