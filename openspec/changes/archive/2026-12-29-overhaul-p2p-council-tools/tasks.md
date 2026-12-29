# Tasks

## 1. Shared Lobby Name & Tool Namespace Helpers

- [x] 1.1 Extract a shared `generateFreeCouncilName(state)` helper from `src/extensions/p2p-council/modal/create-council-layer.ts`, update `CreateCouncilLayer` to use it, and verify existing modal tests pass (`bun test test/extensions/p2p-council/modal/`).
- [x] 1.2 Define the `p2p_council` namespace metadata (`name`, `description`, `instructions`) and tool name constants (`p2p_council__create`, `p2p_council__ls`, `p2p_council__add`, `p2p_council__kick`) in `src/extensions/p2p-council/constants.ts`, and update `notConnectedResult()` in `src/extensions/p2p-council/tools/tool-helpers.ts` to reference `p2p_council__create` and `/p2p-council`; verify typecheck passes (`bun run typecheck`).

## 2. `p2p_council` Namespace Tools & Legacy Renderers

- [x] 2.1 Implement `createP2pCouncilCreateTool` (`p2p_council__create`) accepting optional `{ memberName?, role? }`, rejecting when already connected, generating a free lobby name, auto-detecting `rex`/`tmux` pane metadata, invoking `state.createCouncil(...)`, triggering the `onConnected` callback, and returning structured output; verify unit tests cover default creation, custom identity, already-connected rejection, and name-exhaustion failure.
- [x] 2.2 Refactor `p2p_ls` into `p2p_council__ls` under the `p2p_council` namespace (preserving structured output and text formatting) while keeping a hidden legacy `p2p_ls` renderer for restored transcripts; verify unit tests pass for both `p2p_council__ls` execution and restored `p2p_ls` TUI rendering.
- [x] 2.3 Split `p2p_council` into focused `p2p_council__add` and `p2p_council__kick` tools under the `p2p_council` namespace with dedicated input/output schemas and `mux_required` checks, while keeping a hidden legacy `p2p_council` renderer for restored transcripts; verify unit tests cover `add`, `kick`, Codex support, mux errors, and restored `p2p_council` TUI rendering.
- [x] 2.4 Update `createP2pChatTool` in `src/extensions/p2p-council/tools/p2p-chat.tool.ts` to support explicit `exposure` (`"hidden"` | `"direct"`) and update descriptions/guidelines referencing `p2p_ls` to reference `p2p_council__ls`; verify `p2p_chat` tool tests pass.

## 3. Three-State Exposure Lifecycle in Extension

- [x] 3.1 Update `src/extensions/p2p-council/p2p-council.extension.ts` to register all p2p tools and legacy renderers with `exposure: "hidden"` at load time and reconcile exposures via `syncP2pToolExposures` on `session_start`, modal connect/disconnect, CLI auto-join, and `p2p_council__create` (disabled -> all `hidden`; enabled + disconnected -> `p2p_chat` `hidden`, `create`/`ls` `codemode`, `add`/`kick` `codemode` iff mux else `hidden`; enabled + connected -> `p2p_chat` `direct` + active, namespace tools unchanged); verify `test/extensions/p2p-council/p2p-council.extension.test.ts` covers all lifecycle states, transitions, and host-loss promotion.

## 4. Prompts, Docs, and Full Verification

- [x] 4.1 Update `prompts/p2p_council/council-assign.md` and `docs/p2p-council.md` to document the `p2p_council` codemode namespace (`create`, `ls`, `add`, `kick`), the new exposure lifecycle, and unchanged external-harness MCP tools; verify no stale Pi-side references to standalone `p2p_ls` or `p2p_council(action: ...)` remain in prompts or docs.
- [x] 4.2 Run the full p2p-council test suite, typecheck, and lint (`bun test test/extensions/p2p-council/ && bun run typecheck && bun run lint`) and verify everything passes with zero errors, including `council-mcp-server.test.ts` confirming external harness MCP compatibility.
