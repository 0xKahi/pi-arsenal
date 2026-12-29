# Proposal

## Why

The current `p2p_council` tool setup has two structural drawbacks:
1. When connected to a council, three direct tool schemas (`p2p_chat`, `p2p_ls`, and `p2p_council`) are injected into the model's context even for background/worker agents that only need to perform a task and reply.
2. All p2p tools remain unavailable until a human manually opens `/p2p-council` to create or join a council, preventing automated, agent-driven council workflows (and future capabilities like agent handoff).

## What Changes

- **BREAKING**: Remove standalone Pi tool `p2p_ls` and the monolithic `p2p_council({ action, members })` tool from the model's active toolset, replacing them with a `codemode`-only `p2p_council` namespace containing focused tools:
  - `p2p_council__create` (`tools.p2p_council.create`): programmatically creates and hosts a new council using a generated random lobby name (with optional `memberName` and `role`), rejects if already connected, auto-detects `rex`/`tmux` pane metadata, and activates `p2p_chat` on success.
  - `p2p_council__ls` (`tools.p2p_council.ls`): lists connected council members, roles, statuses, allowed harnesses/variants, and `canKick` permissions.
  - `p2p_council__add` (`tools.p2p_council.add`): spawns council members in `rex`/`tmux` panes.
  - `p2p_council__kick` (`tools.p2p_council.kick`): kicks eligible (`canKick: true`) council members.
- Change p2p tool exposure lifecycle across the three states:
  - **Config disabled (`enabled: false`)**: all p2p tools are registered with `exposure: "hidden"` (invisible to model, `tool_search`, and `codemode`, while preserving renderers for restored history).
  - **Config enabled, disconnected**: `p2p_council` namespace tools use `exposure: "codemode"` (with `add` and `kick` hidden outside `rex`/`tmux`), and `p2p_chat` stays `exposure: "hidden"`.
  - **Config enabled, connected**: `p2p_council` namespace tools remain `exposure: "codemode"`, and `p2p_chat` becomes `exposure: "direct"` (auto-activated).
- Retain hidden legacy renderers for `p2p_ls` and `p2p_council` so restored session transcripts continue to render with their custom TUI components.
- Keep `council-mcp-server.ts` exposing `p2p_ls` and `p2p_chat` over MCP unchanged for external harnesses (Claude, Gemini, Codex).
- Update `prompts/p2p_council/council-assign.md` and docs to reference the `p2p_council` codemode namespace instead of standalone `p2p_ls` / `p2p_council`.

## Capabilities

### New Capabilities

<!-- None: this overhauls existing p2p-council capabilities rather than introducing a separate domain capability. -->

### Modified Capabilities

- `p2p-council-tools`: Replace standalone `p2p_ls` and `p2p_council` with the `p2p_council` codemode namespace (`create`, `ls`, `add`, `kick`), update tool exposure gating (`hidden` / `codemode` / `direct`) across disabled, disconnected, and connected states, and preserve legacy restored-history renderers.
- `p2p-council-agent-management`: Update agent management invocation requirements from `p2p_council(action: "add" | "kick", ...)` to the `p2p_council` namespace tools (`p2p_council__add`, `p2p_council__kick`) and document programmatic council creation (`p2p_council__create`).

## Impact

- **Extension & tools**: `src/extensions/p2p-council/p2p-council.extension.ts`, `src/extensions/p2p-council/tools/` (`p2p-council.tool.ts`, `p2p-ls.tool.ts`, `p2p-chat.tool.ts`, `tool-helpers.ts`), `src/extensions/p2p-council/modal/create-council-layer.ts` (shared random lobby name generator).
- **Prompts & docs**: `prompts/p2p_council/council-assign.md`, `docs/p2p-council.md`.
- **Tests**: `test/extensions/p2p-council/p2p-council.extension.test.ts`, `test/extensions/p2p-council/tools/p2p-council.tool.test.ts`, and `p2p-ls` / `p2p-chat` tool tests.
- **Unchanged**: `src/extensions/p2p-council/council-mcp-server.ts` (external harness MCP surface stays `p2p_ls` + `p2p_chat`).
