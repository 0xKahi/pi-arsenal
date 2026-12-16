# Proposal

## Why

Recent additions to `p2p-council` (Codex and Gemini harnesses, Rex floating layouts, modal/roster flows, and Kitty icons) introduced several correctness bugs, resource leaks, and rendering/discovery bottlenecks. Together they cause multi-second modal stalls, degraded TUI responsiveness over long sessions, and unnecessary code complexity.

This change focuses on **confirmed correctness/leak fixes, high-ROI internal optimizations, and targeted local cleanups** that preserve all existing spec-level contracts (`skip_specs: true`), deferring behavior-touching or speculative changes to a measured follow-up.

## What Changes

### Correctness & Leak Fixes
- **Modal layer disposal leak**: Fix `open-p2p-council-modal.ts` shadowing `ModalDialog.prototype.dispose()` so stacked layers (including `CouncilDetailLayer`) are disposed and unsubscribe from `state.changeListeners` on modal close; also guard `ModalDialog.pushLayer()` so layers pushed after disposal are immediately disposed instead of leaked.
- **Registry data-loss pruning bug**: Distinguish malformed JSON/schema from transient filesystem I/O errors (`EACCES`, `EMFILE`, etc.) in `CouncilRegistry.list()` so transient errors never delete a live council entry and its member MCP configs/tokens.
- **Inbox batcher debounce starvation**: Track a leading flush deadline (`min(pendingDeadline, now + FLUSH_DELAY_MS)`) in `InboxBatcher` so continuous message streams flush at 200ms rather than starving until a quiet gap, while preserving fast recovery from the 2s `IDLE_RETRY_MS` window.
- **Parallel tool tracking in `StatusTracker`**: Track active tools with per-tool `since` timestamps keyed by `toolCallId` instead of a single `activeToolName` slot so parallel tool calls no longer drop status to `thinking` when the first tool finishes.

### High-ROI Performance Optimizations
- **Two-phase modal discovery**: Update `listLiveCouncils` / `open-p2p-council-modal.ts` so live councils render immediately instead of waiting on the 2.25s `REGISTRY_PROMOTION_GRACE_MS` delay of dead MCP-config entries; let grace re-checks and pruning finish in the background with `{ ref: false }` delays while preserving registry ordering, filter text, and user selection.
- **Status widget rendering**: Fix ANSI-per-character border string inflation in `P2PWidgetController.border()` (preserving the `brightCyan` heavy border glyph), hoist `dye.hex(COMMON_COLORS.shinyCyan)` constants, and cap the `linesByWidth` cache.
- **Tool & inbound rendering**: Reuse `context.lastComponent` in `p2p-council.tool.ts` and `p2p-ls.tool.ts`, guarantee `ChatResultComponent` spinner timer cleanup, and slice collapsed previews before normalizing + memoize wrapped rendering in `P2pInboundBox` (cleared on `invalidate()`).
- **Edge-only status debounce**: Debounce only the `tool_end -> thinking` transition (configurable, default `75ms`, cancelled by next `tool_start`, flushed on `idle`/`force`) while preserving real `since` timestamps and immediate `tool_start`/`idle` propagation.

### Targeted Local Cleanups
- **Simplify `gemini-pi-docs.ts`**: Remove ~150 lines of lock file + 20ms recovery polling machinery; keep directory symlink hardening, unlocked `O_NOFOLLOW` read+hash fast path, exclusive `link(temp, path)` first-install (preserving exactly-once concurrent install), and re-hash + atomic `rename` for updates.
- **Local modal/mux cleanups**: Replace brittle positional destructuring `const [, councilFeature] = ARSENAL_FEATURES` with ID lookup (throwing if missing), and extract a shared `parseRexPaneId()` helper in `terminal-mux.ts`.

### Explicitly Out of Scope (Deferred)
- Codex launcher preflight caching (`codex-launcher.mjs` runs in its own child pane process in ~166ms; caching risks credential TOCTOU).
- `SetupTab` default-model resolution (`render()` already memoizes via `this.defaults ??=`; moving to constructor would slow down every modal open).
- Behavior-touching changes requiring delta specs: two-phase `p2p_chat(wait: false)` Codex delivery, bounded `CouncilClient` promotion backoff, spill-file directory/TTL retention, and batched mux liveness.
- Single-digit-N micro-optimizations (broadcast pre-serialization, client-by-name map, double token scan, rex `window_id` cache, `sendChat` external lookup flag) and cross-spawner orchestration merges.

## Capabilities

### New Capabilities
<!-- None -->

### Modified Capabilities
<!-- None: all changes preserve existing spec-level behavior and contracts (`skip_specs: true` set in `.openspec.yaml`). -->

## Impact

- **Extension & modal source**: `src/libs/modal/modal-dialog.ts` and `src/extensions/p2p-council/` (`modal/open-p2p-council-modal.ts`, `registry.util.ts`, `state/inbox-batcher.ts`, `state/status-tracker.ts`, `p2p-council.extension.ts`, `p2p-council-state.ts`, `widget/status-widget-controller.ts`, `tools/p2p-council.tool.ts`, `tools/p2p-ls.tool.ts`, `tools/p2p-chat-result.component.ts`, `communication-presentation.ts`, `gemini-pi-docs.ts`, `terminal-mux.ts`).
- **Tests**: Updated and new regression tests under `test/extensions/p2p-council/` and `test/libs/modal/` covering modal layer disposal and post-dispose `pushLayer`, registry I/O error preservation, two-phase council listing, inbox batcher deadlines, parallel tool tracking + debounce, widget rendering, and lock-free `link`-based Gemini docs installation.
