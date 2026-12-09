# Design

## Context

See `proposal.md` for motivation and scope. `p2p-council` currently concentrates host transport, client transport, promotion, Pi/external spawning, manage RPC, inbox batching, prompt RPC, and status tracking in a single 2,042-line `P2pCouncilState` class (`src/extensions/p2p-council/p2p-council-state.ts`). Supporting utilities, modal layers, tools, and tests have accumulated duplicated logic, synchronous I/O in hot paths, serialized spawn readiness waits, and non-hermetic test registry writes.

All public extension wiring (`p2p-council.extension.ts`), wire protocol compatibility (including legacy `description` fallback for older peers), and TUI/spec behavior must remain intact except for the two spec-level additions in `specs/p2p-council-agent-management/spec.md` and `specs/p2p-council-tools/spec.md`.

## Goals / Non-Goals

**Goals:**
- Reduce multi-member spawn latency from `O(N * boot)` to `O(1 * boot)` while preserving multiplexer split order.
- Remove hot-path `getContextUsage()` scans, double `emitChange()`/widget re-registration churn, modal open blocking, and sync fs/extra subprocess spawns.
- Decompose `P2pCouncilState` into focused collaborators behind a stable facade and consolidate duplicated helpers into existing/new static utility classes following repo conventions.
- Expose structured `outputSchema` + `structuredContent` on `p2p_ls`, `p2p_chat`, and `p2p_council` while keeping default `direct` exposure and `setActiveTools` gating.
- Make the `p2p-council` test suite hermetic, ~40% faster, and free of low-signal/redundant tests before refactoring production code.

**Non-Goals:**
- Changing the WebSocket or Streamable HTTP MCP wire protocols or breaking compatibility with older peers.
- Switching `p2p_*` tools to `codemode` or `deferred` exposure (which would bypass `setActiveTools` gating).
- Wrapping tiny 1-3 function utilities (`identity.util`, `claude-trust.util`, `gemini-agy.util`) in ceremonial static classes.
- Rewriting `gemini-mcp-bridge.ts` to share internal imports (it is copied standalone to `~/.arsenal` and must remain self-contained).

## Decisions

### 1. Split `enqueueSpawn` into serialized split-and-record + concurrent readiness waits
- **Decision:** Keep the spawn queue strictly around `computeSpawnTarget` -> `splitPane` -> recording the pending pane in `spawnedPanes` (for both Pi and external members). Release the queue immediately after recording, then await `joined.promise` / `waitForExternalReady` concurrently across `executeManageRequest` via `Promise.all`.
- **Rationale:** Column ordering only depends on `splitPane` seeing the previously opened pane ID. Today Pi panes are only recorded when their `register` message arrives (`p2p-council-state.ts:881`), which forced holding the lock through the full 15s join wait. Recording at split time (and removing on timeout/failure) preserves exact layout while cutting N-member spawn time by ~Nx.
- **Alternative considered:** Removing the queue entirely. Rejected because concurrent `splitPane` calls race on `computeSpawnTarget` and break vertical-then-horizontal stacking.

### 2. Decouple `getContextUsage()` from `getRoster()` and memoize widget rendering
- **Decision:** Make `hasMember()` a direct `Map.has()` lookup on `councilIdentities` / `members`. Compute `getContextSnapshot()` only in `pushStatus` and welcome/peek responses (not inside `getRoster()`). Emit `onChange` once per lifecycle transition (avoiding `emitChange()` followed by `pushStatus(true)`). Register the widget factory once per connection in `status-widget-controller.ts`, rely on `requestRender`, and cache rendered lines by `(width, stateVersion)` plus harness badges by harness name.
- **Rationale:** Pi's `getContextUsage()` rebuilds and walks the session projection (`O(session)`). Calling it on every `sendChat`, `askPrompt`, and widget render adds unnecessary latency as sessions grow.
- **Alternative considered:** Time-based throttling of `getContextUsage()`. Rejected as more complex than simply not calling it on paths that do not display context.

### 3. Decompose `P2pCouncilState` behind a thin facade
- **Decision:** Keep `P2pCouncilState` as the public entry point so `p2p-council.extension.ts`, tools, modals, and tests keep their call surface, while extracting cohesive internal modules:
```
P2pCouncilState (facade)
  |-- CouncilHost            (HTTP/WS server, auth, routing, broadcast)
  |-- CouncilClient          (connect, reconnect, promotion, peek, incoming dispatch)
  |-- PiMemberSpawner        (pending pi spawns, split-time pane tracking, join timeout)
  |-- ExternalMemberManager  (claude/gemini spawn, liveness, pane chat delivery, kick/cleanup)
  |-- ManageRpc              (manage_request/response correlation & batch execution)
  |-- InboxBatcher           (pure batch selection + debounce/wake flush)
  |-- PendingPrompts         (prompt RPC map, lastActivityAt inactivity checks)
  +-- StatusTracker          (local status dedupe & pushStatus)
```
- **Rationale:** Separates 9 tangled responsibilities, eliminates duplicated reset/prompt-fail/status-update/socket-handshake blocks, and makes `selectInboxBatch` and layout/format logic directly unit-testable.
- **Alternative considered:** Breaking `P2pCouncilState` into multiple top-level services injected separately into tools and modals. Rejected to avoid churning every caller and service registry contract.

### 4. Shared static utilities vs free functions
- **Decision:** Follow the repo's `src/utils/` static-class convention (`PathUtil`, `Atomic`, `RawDataParser`, `FormatUtil`):
  - Extend `PathUtil` with `resolveWorkspacePath()` (deduping 4 `realpathSync` + `ENOENT` copies) and memoize `getPackageRoot()`.
  - Extend `RawDataParser` with `isRecord()` and `readJsonObject(path, { onMalformed })` (deduping 5 `isRecord` copies and 5 JSON readers).
  - Unify `formatTokens` and `formatElapsed` in `src/libs/format/` (fixing the `999_999 -> "1000K"` bug and Multiverse drift).
  - Add focused `p2p-council` utilities: `CouncilValidation` (`validateMemberName`, `validateCouncilName`), `HarnessCatalog` (labels, cached badges, reply-tool names, `allowedHarnesses`, `harnessOf`, merged `HarnessDefaultModel`), `ToolFormatUtil` (`wrapToolDetail`, `singleLine`), `ChatBatchFormatter` + `p2p-chat-result.component.ts`, and modal `TextFieldLayer` + `runJoinOrCreateFlow` (removing the `Proxy` and `{ success: false, error: "" }` sentinel in `open-p2p-council-modal.ts`).
  - Keep `identity.util`, `claude-trust.util`, and `gemini-agy.util` as small focused modules (no artificial class wrappers), making trust/bridge setup async and memoizing the bridge source read.
- **Rationale:** Consolidates genuine duplication without introducing boilerplate wrappers around 1-function files.

### 5. Async modal listing & trimmed tmux chat delivery
- **Decision:** Open `/p2p-council` immediately and populate/refresh live councils asynchronously (retaining the promotion grace wait for entries with MCP configs even when the crashed host PID is dead so in-flight promotions do not lose their MCP configs), and defer `SetupTab` settings reads until the tab is rendered. In `deliverExternalChat`, remove the pre-send `isPaneAlive` check (relying on the existing catch-path liveness check), while keeping tmux `send-keys -l` and `Enter` as separate invocations because combining them into one burst causes Claude's TUI in tmux to treat `Enter` as part of the paste instead of submitting.
- **Rationale:** Removes 2.25-5s modal open stalls on stale entries and cuts external tmux chat from 3 process spawns to 2 without breaking Claude TUI submission.

### 6. Keep `direct` exposure for `p2p_*` tools and add `outputSchema` + `structuredContent`
- **Decision:** Keep default `direct` exposure on `p2p_ls`, `p2p_chat`, and `p2p_council` so `setActiveTools` connection/mux gating remains authoritative, add TypeBox `outputSchema` and matching `structuredContent` payloads to each tool result, and cap `p2p_chat.requests` at `BATCH_MAX_ITEMS` (20).
- **Rationale:** Direct tools are already callable from `codemode` when active; `codemode`/`deferred` exposure would remain callable even when inactive. Adding `structuredContent` makes scripted branching reliable without breaking existing text output or TUI `details`.

### 7. Test hermeticity and speed before code refactoring
- **Decision:** Add an optional registry-directory seam (or isolated `HOME`) to `p2p-council.extension.ts` / `p2p-council.extension.test.ts`, replace fixed `Bun.sleep(4000)` and `Bun.sleep(20/30)` waits with polling, make `PEEK_TIMEOUT_MS`/`WELCOME_TIMEOUT_MS` injectable, remove ~25 redundant/low-signal tests and brittle ANSI/prose assertions, and parameterize the 5 duplicated Claude/Gemini test pairs.
- **Rationale:** Fixes cross-run registry collisions in `~/.arsenal/p2p-councils` and cuts test runtime from ~28-30s to ~16s before touching core state code.

## Risks / Trade-offs

- **Unified `formatTokens` / `formatElapsed` output changes** -> `FormatUtil.formatTokens(1500)` changes from `"2K"` to `"1.5k"` and `999_999` from `"1000K"` to `"1.0M"` when unified with `src/libs/format/tokens.ts`. Mitigation: verify all `p2p-council` widget/format tests and specs; if exact `"2K"` uppercase formatting is pinned by any spec, keep a narrow option rather than silently breaking expectations.
- **tmux `send-keys -l ... \; send-keys Enter` quoting edge cases** -> Combining literal text and `Enter` in one tmux invocation must ensure literal text containing `\;` is not interpreted as a tmux command separator. Mitigation: verify tmux argument boundary behavior in `terminal-mux.test.ts` and keep the file-spill path for multi-line/long/special payloads if needed.
- **Concurrent batch `add` failure rollback** -> Recording Pi panes at split time means a later timeout or disconnect must clean up both the pending registration and the `spawnedPanes` entry. Mitigation: encapsulate split-record-cleanup in `PiMemberSpawner` and cover partial batch failure + timeout in `p2p-council-state.test.ts`.
- **Widget single-registration assumptions** -> Verify Pi's `ui.setWidget` retains a single component instance across `requestRender` calls and properly clears on disconnect/disable. Mitigation: cover connect -> update -> disconnect -> reconnect in `status-widget-controller.test.ts` and `p2p-council.extension.test.ts`.
- **Removing test-only hooks (`debugSimulateCrash`, `spawnExternalClaudeMember`, etc.)** -> Existing tests call these helpers. Mitigation: migrate those tests to exercise public/injectable seams (e.g., closing the host socket/server or calling `manageMembers`) before deleting the production hooks.
