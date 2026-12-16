# Tasks

## 1. Modal Disposal & Layer Leak Fixes

- [x] 1.1 Guard `ModalDialog.pushLayer()` in `src/libs/modal/modal-dialog.ts` so pushing a layer after `disposed === true` immediately disposes the layer and returns early; add a unit test in `test/libs/modal/` and verify it passes with `bun test test/libs/modal/`.
- [x] 1.2 Delegate to the bound `ModalDialog.prototype.dispose()` inside the `dispose()` override in `src/extensions/p2p-council/modal/open-p2p-council-modal.ts`, replace positional `ARSENAL_FEATURES` destructuring with ID lookup (throwing if missing), and add regression tests in `test/extensions/p2p-council/modal/open-p2p-council-modal.test.ts` verifying `CouncilDetailLayer` unsubscribes from `state.changeListeners` on modal close and repeated `dispose()` stays idempotent (`bun test test/extensions/p2p-council/modal/open-p2p-council-modal.test.ts`).

## 2. Registry Pruning Safety & Two-Phase Modal Discovery

- [x] 2.1 Add `readEntryStatus(name)` in `src/extensions/p2p-council/registry.util.ts` so `CouncilRegistry.list()` prunes only malformed JSON/schema entries and skips `ENOENT` or transient I/O errors (`EACCES`, `EMFILE`, etc.) without deleting entries or MCP configs; add an I/O-error preservation test (e.g. `chmod 0o000`, skipped when running as root) alongside existing malformed-entry tests and verify `bun test test/extensions/p2p-council/registry.util.test.ts`.
- [x] 2.2 Implement two-phase discovery in `listLiveCouncils()` (`src/extensions/p2p-council/registry.util.ts`) with `{ onLiveEntries }` and `{ ref: false }` on the promotion-grace `delay`, preserving registry order and letting background pruning finish on modal close; wire `open-p2p-council-modal.ts` to paint live entries immediately, keep `"Checking for live councils..."` until phase 2 settles, and preserve both filter query and selected item across refreshes; add regression tests in `registry.util.test.ts` and `open-p2p-council-modal.test.ts` and verify both pass.

## 3. Inbox Batcher Deadline & Parallel Tool Status Tracking

- [x] 3.1 Update `InboxBatcher` (`src/extensions/p2p-council/state/inbox-batcher.ts`) to track `nextFlushAt` (set after `pause()` inside `schedule()`) and only reschedule on `receive()` when `nextFlushAt === undefined || target < nextFlushAt`; add direct unit tests in `test/extensions/p2p-council/state/inbox-batcher.test.ts` (with an injected clock/timer) covering burst non-starvation, `IDLE_RETRY_MS` fast recovery, and `wake()`, and verify `bun test test/extensions/p2p-council/state/inbox-batcher.test.ts test/extensions/p2p-council/p2p-council-state.test.ts`.
- [x] 3.2 Update `StatusTracker` (`src/extensions/p2p-council/state/status-tracker.ts`), `P2pCouncilState.setActiveTool()` (`src/extensions/p2p-council/p2p-council-state.ts`), and `p2p-council.extension.ts` to track active tools in `Map<string, { name: string; since: number }>` keyed by `toolCallId` (preserving backwards-compatible `setActiveTool(name, token)` calls), clear on `agent_start`/`setAgentRunning(false)`/`resetActivity()`, and add a configurable `toolEndDebounceMs` (default `75`, set to `0` in `test/extensions/p2p-council/test-support.ts`) strictly on the `tool -> thinking` edge while tracking sent `lastKind`/`lastTool`/`lastSince`; add direct `StatusTracker` unit tests in `test/extensions/p2p-council/state/status-tracker.test.ts` and verify `bun test test/extensions/p2p-council/state/status-tracker.test.ts test/extensions/p2p-council/p2p-council-state.test.ts test/extensions/p2p-council/p2p-council.extension.test.ts`.

## 4. Widget, Tool & Inbound Rendering Optimizations

- [x] 4.1 Optimize `P2PWidgetController` (`src/extensions/p2p-council/widget/status-widget-controller.ts`): render `border()` horizontal fill as a single `brightCyan`-colored string instead of ANSI-per-character `repeatToWidth`, hoist `SHINY_CYAN` and border corner glyphs to module scope, and cap `linesByWidth` to 2 entries; verify with `bun test test/extensions/p2p-council/widget/`.
- [x] 4.2 Reuse `context.lastComponent` in `src/extensions/p2p-council/tools/p2p-council.tool.ts` and `src/extensions/p2p-council/tools/p2p-ls.tool.ts` (resetting all per-render state in `update()`), ensure `ChatResultComponent` (`src/extensions/p2p-council/tools/p2p-chat-result.component.ts`) cleans up its spinner interval cleanly, and update `P2pInboundBox` (`src/extensions/p2p-council/communication-presentation.ts`) to slice collapsed previews before normalizing and cache rendered lines (cleared in `invalidate()`); verify with `bun test test/extensions/p2p-council/tools/ test/extensions/p2p-council/communication-presentation.test.ts`.

## 5. Lock-Free Gemini Pi Docs & Terminal Mux Cleanup

- [x] 5.1 Remove the lock file and 20ms recovery polling machinery from `src/extensions/p2p-council/gemini-pi-docs.ts` while retaining directory symlink checks, unlocked `O_NOFOLLOW` read+hash fast path, exclusive `link(tempPath, path)` for first-install (re-reading on `EEXIST`), and re-hash before atomic `rename()` on updates; update `test/extensions/p2p-council/gemini-pi-docs.test.ts` (removing lock/recovery tests while keeping the 6-process concurrent first-install test and symlink hardening tests) and verify `bun test test/extensions/p2p-council/gemini-pi-docs.test.ts`.
- [x] 5.2 Extract `parseRexPaneId(stdout, context)` in `src/extensions/p2p-council/terminal-mux.ts` for both float and split paths and verify `bun test test/extensions/p2p-council/terminal-mux.test.ts`.

## 6. Full Verification

- [x] 6.1 Run the full `p2p-council` test suite (`bun test test/extensions/p2p-council/ test/libs/modal/`), typecheck, and lint/format check (`bun run check` or project equivalent) and confirm zero failures or regressions.
