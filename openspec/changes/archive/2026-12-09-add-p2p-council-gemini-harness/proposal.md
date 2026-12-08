# Proposal

## Why

`p2p_council` currently supports only `claude` as an external harness alongside native `pi` sessions, preventing councils from spawning and collaborating with Google Gemini models through Antigravity CLI (`agy`), which replaced Gemini CLI for Google AI Pro/Ultra and free tiers. Adding `gemini` as a first-class external harness lets Pi councils mix Pi, Claude, and Antigravity (`agy`) agents over the existing host Streamable HTTP MCP bridge while updating the TUI variants header so multi-harness variant availability stays scannable at a glance.

## What Changes

- Add `"gemini"` as a supported external harness in `p2p_council.externalHarnesses` alongside `"claude"`, and add `p2p_council.variants.gemini` (`{ model?: string, effort?: "low" | "medium" | "high" | "xhigh" | "max" }`) with nested global and trusted-project config merging and default model/effort resolution from `~/.gemini/antigravity-cli/settings.json`.
- Extend council host management (`p2p_council`) to spawn, monitor, message, kick, and recover `gemini` members backed by Antigravity CLI (`agy`) in `rex`/`tmux` panes:
  - Reuse the host's stateless Streamable HTTP `/mcp` endpoint with per-member Bearer authentication and `0600` registry MCP config files (the same format used for Claude) for both active calls and failover recovery.
  - Ensure a single managed `stdio` server entry (`p2p-council`) exists in `~/.gemini/config/mcp_config.json` pointing to a lightweight stdio-to-HTTP bridge (`gemini-mcp-bridge.ts`), keeping Bearer tokens out of the global MCP config and isolating each Gemini pane so it never sees sibling council members' servers.
  - Inject `P2P_COUNCIL_MCP_CONFIG=<configPath>` into each spawned `agy` pane's environment so its stdio bridge forwards `p2p_ls` and `p2p_chat` to the member's authenticated host `/mcp` URL; when unset (non-council `agy` sessions), the bridge initializes cleanly and exposes `tools: []`.
  - Pass a temporary `0600` session settings file via `agy --settings <path>` granting `permissions.allow: ["mcp(p2p-council/*)"]` and scoped `trustedWorkspaces: [cwd]` (only when target `cwd` is equal to or inside the caller's workspace).
  - Launch `env P2P_COUNCIL_MCP_CONFIG=<configPath> agy` with optional `--model` and `--effort`, `--settings <path>`, and `--prompt-interactive <prompt>` delivering the member's council name, role, and `p2p-council` MCP tool usage instructions.
  - Deliver outbound `p2p_chat(wait: false)` messages into the `agy` pane with a reply reminder referencing the `p2p-council` MCP `p2p_chat` tool, and reject `wait: true` per-entry as with other external harnesses.
- Add the `[gemini]` harness badge in `formatHarnessBadge` using the eight-stop Antigravity (`agy`) icon gradient (`#67B9F4`, `#67B9F4`, `#6DC694`, `#9EC345`, `#DBB131`, `#F2922E`, `#F0583B`, `#8373B0`), one color per character in order (`[`, `g`, `e`, `m`, `i`, `n`, `i`, `]`).
- Update the TUI variants header in `p2p_ls` and `p2p_council` (`add`) to render a `variants:` block using colored harness badges (`[pi]`, `[claude]`, `[gemini]`), showing `[default, ...]` when available or `none` when an external harness is not enabled, followed by a blank `│` separator line before the member tree.
- Display configured `gemini` variants in the `/p2p-council` `Setup` tab and include `allowed_gemini_variants` in `p2p_ls` structured/text output when `gemini` is enabled.

## Capabilities

### New Capabilities

<!-- None: this change extends existing p2p-council capabilities rather than introducing a separate capability domain. -->

### Modified Capabilities

- `p2p-council-config`: Add `"gemini"` to `externalHarnesses` and add `variants.gemini` (`model`, `effort`) with nested layer merging.
- `p2p-council-agent-management`: Support spawning, readiness/liveness tracking, outbound pane messaging, kicking, and scoped workspace trust for external `gemini` members backed by Antigravity CLI (`agy`).
- `p2p-council-tools`: Accept `"gemini"` in `p2p_council` and `p2p_ls`, add the `[gemini]` gradient badge to unified tool rendering, and update `p2p_ls` and `p2p_council` (`add`) TUI variants headers to use colored harness badges with `none` for disabled external harnesses.
- `p2p-council-status-widget`: Include the `[gemini]` per-character gradient badge in status box member rows.
- `p2p-council-command`: Display configured `gemini` variants alongside `pi` and `claude` variants in the `/p2p-council` `Setup` tab.
- `p2p-council-networking`: Generalize external member roster visibility and host-failover metadata/MCP recovery from Claude-only to external harnesses (`claude` and `gemini`).

## Impact

- **Config & Schemas**: `src/schemas/p2p-council.config.schema.ts`, `src/schemas/config.schema.ts`, `src/config/config-loader.ts`, `assets/config.schema.json` (`bun run buildSchema`).
- **Council Runtime & Protocol**: `src/extensions/p2p-council/protocol.types.ts`, `src/extensions/p2p-council/p2p-council-state.ts`, `src/extensions/p2p-council/registry.util.ts`, `src/extensions/p2p-council/harness-defaults.util.ts`, `src/extensions/p2p-council/gemini-agy.util.ts` (managing the single `p2p-council` stdio entry in `~/.gemini/config/mcp_config.json` and temporary `agy` session settings files), and `src/extensions/p2p-council/gemini-mcp-bridge.ts` (the stdio-to-HTTP MCP bridge).
- **Tools, Formatting & UI**: `src/extensions/p2p-council/format.util.ts`, `src/extensions/p2p-council/tools/p2p-council.tool.ts`, `src/extensions/p2p-council/tools/p2p-ls.tool.ts`, `src/extensions/p2p-council/tools/p2p-chat.tool.ts`, `src/extensions/p2p-council/modal/setup-tab.ts`.
- **Docs & Tests**: `docs/p2p-council.md`, `README.md`, and unit/integration tests covering config schema/merging, badge formatting, `agy` spawn/MCP/settings cleanup, failover, tool rendering, and Setup tab output.
