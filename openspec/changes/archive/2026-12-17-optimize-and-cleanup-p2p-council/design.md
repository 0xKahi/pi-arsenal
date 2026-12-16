# Design

## Context

See `proposal.md` for motivation and scope. This change operates inside `src/extensions/p2p-council/` (plus one post-dispose guard in `src/libs/modal/modal-dialog.ts`) without altering external tool schemas, wire protocols, or spec-level contracts. All existing requirements across `openspec/specs/p2p-council-*/` remain intact (`skip_specs: true`).

## Goals / Non-Goals

**Goals:**
- Eliminate confirmed leaks (`CouncilDetailLayer` listener leak on modal close and post-dispose `pushLayer`, `ChatResultComponent` timer retention, unbounded `linesByWidth` cache) and the registry transient-error data-loss bug.
- Remove the primary user-visible stalls (2.25s modal list wait on dead MCP councils, ANSI-per-char widget border bloat, `InboxBatcher` debounce starvation, parallel-tool status flapping, uncached inbound/tool rendering).
- Simplify `gemini-pi-docs.ts` by removing lock/recovery polling while preserving symlink hardening and exactly-once concurrent first installation.

**Non-Goals:**
- Changing wire message formats, tool schemas, or observable delivery/promotion/spill-file semantics.
- Converting `CouncilRegistry` to an async API across all callers or aborting background registry pruning on modal close.
- Moving `SetupTab` defaults to construction (already memoized on first tab render).
- Merging `PiMemberSpawner` and `ExternalMemberManager` spawn lifecycles or caching `codex-launcher.mjs` preflight checks.

## Decisions

### 1. Modal disposal delegates to `ModalDialog.prototype.dispose()` + post-dispose `pushLayer` guard
- **Decision**:
  - In `buildCouncilModalFactory()` (`src/extensions/p2p-council/modal/open-p2p-council-modal.ts`), capture `const disposeDialog = dialog.dispose.bind(dialog)` before `Object.assign(dialog, { dispose() { ... } })`, and invoke `disposeDialog()` inside the override alongside `clearTimeout(listTimer)`, `settingsTab.dispose()`, and `vim.disposeAll()`.
  - In `ModalDialog.pushLayer()` (`src/libs/modal/modal-dialog.ts:256`), check `if (this.disposed) { layer.dispose?.(); return; }` before pushing onto `this.layerStacks`.
- **Why**: `ModalDialog.prototype.dispose()` is idempotent and disposes every layer in `layerStacks` (including `CouncilDetailLayer`, which unsubscribes from `state.changeListeners`). Guarding `pushLayer()` closes the race where a pending async submit pushes a layer after dialog close.

### 2. Distinguish malformed entries from transient I/O errors in `CouncilRegistry`
- **Decision**: Add a private `readEntryStatus(name)` helper returning `{ status: 'ok', entry } | { status: 'missing' } | { status: 'malformed' } | { status: 'io_error' }`. Only `status === 'malformed'` (JSON `SyntaxError` or `!isCouncilRegistryEntry(parsed)`) triggers `this.remove(name)` inside `list()`. `ENOENT` (`missing`) and transient `ErrnoException`s (`EACCES`, `EMFILE`, etc.) are skipped without deletion. Keep `public read(name)` returning `CouncilRegistryEntry | undefined` for caller compatibility.
- **Why**: `remove(name)` deletes both `<name>.json` and all associated member MCP configs (bearer tokens). Pruning on a transient read error silently destroys credentials for a live council. In `listLiveCouncils`, an `io_error` on re-read also makes `sameHost` false, safely preventing removal.

### 3. Two-phase council discovery for `/p2p-council` (background prune, order/filter/selection preserved)
- **Decision**: Keep `listLiveCouncils(registry, options?)` returning the final `Promise<CouncilRegistryEntry[]>` in registry order (preserving existing callers and tests), and add an optional `{ onLiveEntries?: (entries: CouncilRegistryEntry[]) => void }` callback (keeping `loadLiveCouncils: () => Promise<CouncilRegistryEntry[]>` compatible):
  - Phase 1: For each entry from `registry.list()`, run `isEntryLive(entry)` in parallel. Once initial probes finish, emit all immediately live entries in registry order via `onLiveEntries` so the modal paints live councils without waiting on dead ones.
  - Phase 2: Dead entries without MCP configs are pruned immediately; dead entries *with* MCP configs await `delay(REGISTRY_PROMOTION_GRACE_MS, undefined, { ref: false })` in the background, re-check liveness, and either include a newly promoted council in the final resolved array or prune if still dead and unchanged.
  - Do **not** abort pruning on modal close: `closed` already ignores late UI updates, and `{ ref: false }` ensures background delays never hold the process open while preventing dead entries and token files from leaking forever.
  - In `open-p2p-council-modal.ts`, keep `"Checking for live councils..."` until phase 2 settles, reconcile updates by council name in registry order, and preserve **both** the user's current filter text and selected item across phase 1 -> phase 2 refreshes.
- **Why**: Eliminates the 2.25s modal stall without breaking background pruning, registry ordering, or mid-filter/mid-selection navigation.

### 4. `InboxBatcher` leading deadline (`min(pendingDeadline, now + FLUSH_DELAY_MS)`)
- **Decision**: Track `private nextFlushAt: number | undefined` in `InboxBatcher` (`src/extensions/p2p-council/state/inbox-batcher.ts`).
  - `receive(item)` computes `target = Date.now() + FLUSH_DELAY_MS` and only reschedules if `this.nextFlushAt === undefined || target < this.nextFlushAt`.
  - `schedule(delay)` calls `pause()` first, then sets `this.nextFlushAt = Date.now() + delay` and arms the unref'd timer.
  - `wake()` calls `schedule(0)`. `pause()` and `flush()` clear `this.nextFlushAt = undefined`.
- **Why**: Prevents continuous message bursts from starving the 200ms flush timer while ensuring messages arriving during the 2s `IDLE_RETRY_MS` window still trigger a fast 200ms check.

### 5. `StatusTracker` parallel tool tracking by `toolCallId` + configurable edge-only debounce
- **Decision**:
  - Replace `activeToolName: string | null` with `activeTools = new Map<string, { name: string; since: number }>()` keyed by `toolCallId`.
  - Extend `setActiveTool(toolName, token, toolCallId?)` backwards-compatibly: a non-null `toolName` without `toolCallId` uses a single synthetic key (replacing any prior synthetic entry); `null` without `toolCallId` clears the entire map. Clear the map on `agent_start`, `setAgentRunning(false)`, and `resetActivity()`.
  - `derive()` returns `{ kind: 'tool', toolName: entry.name, since: entry.since }` from the most recently inserted remaining entry while `activeTools.size > 0`.
  - Add a configurable `toolEndDebounceMs` constructor dep (default `75`, set to `0` in `test-support.ts`) applied *only* on the `tool -> thinking` transition:
    - Record the real transition `since` when the last tool ends and arm an unref'd timer.
    - Track `lastKind`/`lastTool`/`lastSince` as what was **actually sent** (not what `derive()` returns).
    - If a new `tool_execution_start` arrives while debouncing, cancel the timer and push the new tool status (even if the same tool name, since `since` changed).
    - `idle` (`setAgentRunning(false)`), `force`, `resetConnection()`, `resetActivity()`, and `dispose()` cancel any pending timer immediately (`idle`/`force` push immediately).
- **Why**: Fixes parallel-tool status dropping to `thinking` and preserves accurate per-tool `since` times, halves broadcast traffic on back-to-back tool calls, and keeps existing tests synchronous when `toolEndDebounceMs: 0`.

### 6. Widget border fix, `dye.hex` hoisting, and bounded `linesByWidth` cache
- **Decision**:
  - In `P2PWidgetController` (`src/extensions/p2p-council/widget/status-widget-controller.ts`), hoist `const SHINY_CYAN = dye.hex(COMMON_COLORS.shinyCyan)` and pre-color border corner glyphs at module scope.
  - In `border()`, render the horizontal fill with a single ANSI wrap using the existing heavy glyph and `fg: 'brightCyan'` (`dye.colorize('━'.repeat(fillWidth), { fg: 'brightCyan' })`) rather than repeating an ANSI-wrapped single character via `repeatToWidth(borderChar('horizontal'), ...)`.
  - Cap `linesByWidth` to at most 2 entries (evicting the oldest key on insert).
- **Why**: Cuts per-border escape sequences from ~120 to 1 while keeping exact visual parity and bounding resize cache growth.

### 7. Tool component reuse, timer cleanup, and `P2pInboundBox` caching
- **Decision**:
  - In `p2p-council.tool.ts` and `p2p-ls.tool.ts`, reuse `context.lastComponent` (matching `p2p-chat.tool.ts`) and ensure `update()` resets all per-render fields cleanly.
  - Ensure `ChatResultComponent` clears its spinner interval on terminal states and exposes `dispose()`.
  - In `P2pInboundBox` (`src/extensions/p2p-council/communication-presentation.ts`), slice collapsed previews to `COLLAPSED_PREVIEW_LINES` before running ANSI-strip/regex normalization, cache rendered lines keyed by `(width, expanded)` plus a snapshot/version (not a mutated array reference), and clear the cache inside `invalidate()`.

### 8. Lock-free `gemini-pi-docs.ts` using exclusive `link()` + re-hash `rename()`
- **Decision**: Delete `lockPath`, `acquireRecovery`, `readLockPid`, `alive`, and the 20ms lock polling loop (~150 lines) from `src/extensions/p2p-council/gemini-pi-docs.ts`. Keep directory `mkdir` + `lstat` symlink rejection and `O_RDONLY | O_NOFOLLOW | O_NONBLOCK` read + SHA-256 hash fast path:
  - When the target skill file does **not** exist: write `rendered` to `tempPath` (`wx`, `0o600`), then attempt `link(tempPath, path)`. If `link` succeeds, return `{ path, updated: true }`. If `link` fails with `EEXIST`, re-read and hash `path`; if unchanged, return `{ path, updated: false }`, otherwise fall through to the replace path.
  - When the target exists with differing content: write `tempPath`, re-hash `path` immediately before `rename(tempPath, path)` to skip redundant writes, then `rename`.
  - Do **not** add in-memory memoization so manual edits/deletions under `~/.gemini` mid-session are repaired on the next spawn.
- **Why**: Satisfies the `p2p-council-agent-management` spec requirement ("Concurrent processes SHALL avoid redundant identical updates") and the 6-process concurrent first-install test (`updated: true` exactly once) with zero lock files or polling.

### 9. Targeted local cleanups
- **`ARSENAL_FEATURES` lookup**: Replace `const [, councilFeature] = ARSENAL_FEATURES` in `open-p2p-council-modal.ts` with `ARSENAL_FEATURES.find(f => f.id === 'p2p_council')`, throwing an explicit error if not found.
- **Rex JSON parsing**: Extract `parseRexPaneId(stdout, context)` in `terminal-mux.ts` for both float and split paths.

## Risks / Trade-offs

- **[Phase-2 modal update while user is filtering or navigating]** -> Reconciling live councils after 2.25s could disrupt selection or clear the filter query. Mitigation: re-apply the current filter query (not `''`) and restore selection by council name (or `'create'`).
- **[`InboxBatcher` burst splitting]** -> A burst of 3 messages 150ms apart now flushes the first two at 200ms and the third in the next turn instead of waiting for a 200ms quiet gap. Acceptable tradeoff to eliminate unbounded starvation.
- **[`StatusTracker` local vs. peer view during 75ms debounce]** -> Local `getRoster()` reads `derive()` (`thinking`) while peers see `tool` for up to 75ms. Mitigation: configurable `toolEndDebounceMs` (default `75`, `0` in `test-support.ts`) keeps existing tests deterministic.
- **[Fake timers and `Date.now()` in `bun:test`]** -> `jest.useFakeTimers` may not advance `Date.now()` consistently across all helpers. Mitigation: inject a `now?: () => number` clock or verify fake-timer `Date.now()` behavior in the new `InboxBatcher` and `StatusTracker` unit tests.
