# Proposal

## Why

The `p2p-council` extension has grown organically across networking, external harnesses (Claude and Gemini), modal UI, tools, and tests, leaving behind a 2,042-line `P2pCouncilState` god class, serialized spawn readiness waits that multiply startup latency by batch size, hot-path `getContextUsage()` and sync I/O bottlenecks, duplicated utilities, dead code, and non-hermetic/sleep-heavy tests. Cleaning up the implementation and test suite now will make council member spawning and UI responsiveness noticeably faster, simplify future maintenance, and give `codemode` callers structured tool outputs without weakening dynamic tool gating.

## What Changes

- **Test Suite Hermeticity, Speed & Cleanup**:
  - Isolate `CouncilRegistry` in `p2p-council.extension.test.ts` so tests never write to the real `~/.arsenal/p2p-councils` directory.
  - Replace fixed `Bun.sleep(4000)` waits in `modal/council-detail-layer.test.ts` (~12s) and timing sleeps in `p2p-council.extension.test.ts` with polling, and make `PEEK_TIMEOUT_MS`/`WELCOME_TIMEOUT_MS` injectable.
  - Remove ~25 redundant or low-signal tests and brittle ANSI/prose assertions, parameterize 5 duplicated Claude/Gemini test pairs, decouple private-field casts, and add independent coverage for `setAgentRunning`.
- **Dead Code Removal & Shared Utilities / Static Classes**:
  - Remove unused exports and dead branches across `src/extensions/p2p-council/` and `src/utils/` (unused `Atomic`/`PathUtil`/`RawDataParser` methods, dead tool/modal/protocol fields, and test-only hooks on production modules).
  - Consolidate repeated helpers into existing static classes (`PathUtil.resolveWorkspacePath`, `RawDataParser.isRecord`/`readJsonObject`, `src/libs/format/` unified `formatTokens` and `formatElapsed`) and new focused `p2p-council` helpers (`CouncilValidation`, `HarnessCatalog`, `ToolFormatUtil`, `ChatBatchFormatter`, `TextFieldLayer`, and a single `runJoinOrCreateFlow` modal helper).
- **Performance & State Decomposition**:
  - Serialize only multiplexer pane splits + pane recording in `enqueueSpawn`, then await Pi and external member readiness concurrently (`Promise.all`) during batch `p2p_council(action: "add")` calls.
  - Eliminate `getContextUsage()` calls from `hasMember()` and unnecessary `getRoster()` paths, cache widget lines and harness badges, stop double `emitChange()` on connect/attach/refresh, and avoid re-registering the widget factory on every update.
  - Make Claude trust and Gemini bridge setup async/memoized, cache `identity.role`, drop the redundant `isPaneAlive` pre-check in external chat delivery (keeping separate tmux `send-keys -l` and `Enter` calls so Claude's TUI submits reliably), and unblock `/p2p-council` modal open from stale-council grace sleeps and `SetupTab` sync reads.
  - Decompose `p2p-council-state.ts` into a thin `P2pCouncilState` facade delegating to focused collaborators (`CouncilHost`, `CouncilClient`, `PiMemberSpawner`, `ExternalMemberManager`, `ManageRpc`, `InboxBatcher`, `PendingPrompts`, `StatusTracker`).
- **Codemode Structured Outputs & Batch Bound**:
  - Keep `p2p_ls`, `p2p_chat`, and `p2p_council` on default `direct` exposure (preserving `setActiveTools` connection/mux gating) while adding `outputSchema` and `structuredContent` so codemode scripts can branch on structured results without text parsing.
  - Cap `p2p_chat` `requests` at `BATCH_MAX_ITEMS` (20), matching `p2p_council`.

## Capabilities

### New Capabilities
- *(none)*

### Modified Capabilities
- `p2p-council-agent-management`: Concurrent member readiness waits after serialized pane splits during batched `p2p_council(action: "add")` execution.
- `p2p-council-tools`: Structured `outputSchema` + `structuredContent` for `p2p_ls`, `p2p_chat`, and `p2p_council` (retaining `direct` exposure and connection/mux gating), plus `maxItems: 20` on `p2p_chat` `requests`.

## Impact

- **Source code**: `src/extensions/p2p-council/**`, `src/schemas/p2p-council.config.schema.ts`, `src/libs/format/`, and dead-code/shared-helper updates in `src/utils/{atomic,path,raw-data-parser}.util.ts`.
- **Tests**: `test/extensions/p2p-council/**` and `test/config/p2p-council.config.schema.test.ts` (hermetic registry isolation, ~40% faster runtime, ~25 low-signal tests removed, Claude/Gemini pairs parameterized).
- **Compatibility**: No breaking wire protocol changes; legacy `description` wire fallback is preserved for older peers. Tool text outputs and TUI rendering remain backward-compatible, with additive `structuredContent` for codemode callers.
