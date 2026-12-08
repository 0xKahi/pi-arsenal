# Design

## Context

`p2p_council` already has a complete external-harness foundation built around Claude (`claude`):
- Stateless Streamable HTTP MCP server on the council host (`POST /mcp`, per-member Bearer auth, `Origin` rejection, `p2p_ls` and batched `p2p_chat`).
- Multiplexer pane spawning and text submission (`terminal-mux.ts`, supporting `rex` and `tmux`, with `0600` spill files for messages >1500 chars or multiline).
- External member lifecycle tracking in `p2p-council-state.ts` (readiness wait via MCP `onMemberReady`, 30s liveness polling, kick cleanup, and failover recovery via `registry.util.ts`).
- Unified harness badge rendering in `format.util.ts` (`formatHarnessBadge`), reused by the status widget and all three p2p tools.

See `proposal.md` for motivation and scope, and `specs/` for normative behavior.

## Goals / Non-Goals

**Goals:**
- Generalize the external-harness machinery in `p2p-council-state.ts`, schemas, protocol, and tools so `claude` and `gemini` share the same host `/mcp`, liveness, outbound delivery, kick, and failover lifecycle.
- Integrate Antigravity CLI (`agy`) cleanly under the `gemini` harness identifier without modifying target repository files or global `agy` workspace-trust settings.
- Render `[gemini]` using the eight-stop Antigravity (`agy`) icon gradient, one color per character including brackets.
- Unify the TUI variants header in `p2p_ls` and `p2p_council` (`add`) to display badge-labeled variant lists (`[pi]`, `[claude]`, `[gemini]`, with `none` for disabled external harnesses).

**Non-Goals:**
- Supporting legacy `gemini` CLI (`@google/gemini-cli`) alongside `agy`.
- Supporting `p2p_chat(wait: true)` for `gemini` (all external harnesses remain `wait: false`-only).
- Allowing external harnesses to call `p2p_council` (`add`/`kick`) or participate in host election.

## Decisions

### 1. Harness Identifier `"gemini"` Backed by Antigravity CLI (`agy`)
- **Choice**: Keep the config/protocol/tool harness ID as `"gemini"` and the badge as `[gemini]`, while spawning the `agy` binary.
- **Rationale**: Users think of the capability by model/family (`pi`, `claude`, `gemini`) and `agy` is Google's official successor to Gemini CLI for personal/Pro/Ultra tiers.
- **Alternative considered**: Naming the harness `"agy"` or `"antigravity"`. Rejected by user preference for consistent `[pi]` / `[claude]` / `[gemini]` naming.

### 2. Single `p2p-council` Stdio MCP Bridge + Per-Pane `P2P_COUNCIL_MCP_CONFIG` Env Var
- **Choice**: Because `agy` has no `--mcp-config` CLI flag, no `--settings` MCP allowlist/override, and does not expand OS environment variables in `mcp_config.json`, registering per-member HTTP entries in global `~/.gemini/config/mcp_config.json` causes every `agy` session to load every sibling member's server (duplicating tools and allowing accidental cross-member impersonation) and writes Bearer tokens to a global file. Instead, the host will:
  1. Write the standard `0600` per-member MCP config file in the council registry (`registry.writeMcpConfig`) containing the member's `http://127.0.0.1:<port>/mcp?member=<name>` URL and per-member Bearer token — the exact same file used for Claude and for host-failover token recovery (`findMcpConfig` / `readMcpConfigToken`).
  2. Ensure a single managed `stdio` entry named `"p2p-council"` exists in `~/.gemini/config/mcp_config.json`:
     ```json
     {
       "mcpServers": {
         "p2p-council": {
           "command": "bun",
           "args": ["<resolved path to gemini-mcp-bridge.ts>"]
         }
       }
     }
     ```
     using a lockfile-guarded atomic `0600` write that treats an empty/whitespace-only file as `{}` and preserves all unrelated entries. No Bearer tokens or per-member keys are written to `mcp_config.json`.
  3. Launch the Gemini pane with `P2P_COUNCIL_MCP_CONFIG=<configPath>` in its environment (`env P2P_COUNCIL_MCP_CONFIG=<configPath> agy ...`). Because `agy` spawns stdio MCP servers as child processes, each pane's bridge inherits its own `P2P_COUNCIL_MCP_CONFIG`, reads the URL and Bearer token from that `0600` file, and forwards MCP JSON-RPC requests (`initialize`, `notifications/initialized`, `tools/list`, `tools/call`) to the host's `/mcp` endpoint.
  4. When `P2P_COUNCIL_MCP_CONFIG` is unset or the referenced file is absent (e.g., normal non-council `agy` sessions), the bridge completes MCP `initialize` cleanly and returns `{ tools: [] }` for `tools/list` (and a clear error on `tools/call`), causing zero startup errors and zero council tool clutter.
- **Rationale**: Every Gemini pane sees only a single `p2p-council` MCP server (matching Claude), sibling Gemini members cannot see or impersonate each other's credentials, no secrets are written to global `~/.gemini/config/mcp_config.json`, no per-member `mcp_config.json` cleanup is needed on kick/liveness/crash, and host failover works transparently because the registry config file and host port are preserved.
- **Alternatives considered**:
  - Per-member HTTP entries in `~/.gemini/config/mcp_config.json`: rejected because `agy` loads all global entries into every session (tool duplication, cross-member impersonation, global token storage, and SIGKILL leaks).
  - Writing `<cwd>/.agents/mcp_config.json`: rejected because it pollutes git status and still collides when two `gemini` members share a workspace.
  - Routing by `paneId` (`TMUX_PANE` / `REX_PANE_ID`) instead of `P2P_COUNCIL_MCP_CONFIG`: rejected as the primary auth mechanism because `P2P_COUNCIL_MCP_CONFIG` carries an unforgeable 32-byte random Bearer token and works identically across both `tmux` and `rex`.

### 3. Session-Scoped `--settings` File for MCP Tool Approval and Scoped Workspace Trust
- **Choice**: For each spawned `gemini` member, write a temporary `0600` JSON file (`<configPath>.agy-settings`, tracked on the external member record and swept by `registry.remove` on council dissolve) passed via `agy --settings <path>`:
  ```json
  {
    "permissions": {
      "allow": ["mcp(p2p-council/*)"]
    },
    "trustedWorkspaces": ["<resolvedCwd>"]
  }
  ```
  Include `trustedWorkspaces` **only** when `resolvedCwd` is equal to or inside the caller's workspace (the same path-containment check used by Claude's workspace auto-trust).
- **Rationale**: `agy --settings <path>` applies settings for that session only and never saves them to `~/.gemini/antigravity-cli/settings.json`. Auto-allowing `mcp(p2p-council/*)` prevents interactive permission prompts on `p2p_ls`/`p2p_chat`.

### 4. Startup Prompt via `--prompt-interactive` and Outbound Reply Reminder
- **Choice**: Launch `agy` with:
  `env P2P_COUNCIL_MCP_CONFIG=<configPath> agy [--model <m>] [--effort <e>] --settings <settingsPath> --prompt-interactive <prompt>`
  where `<prompt>` states the member's name, council name, assigned role, and instructs it to use the `p2p-council` MCP server's `p2p_ls` and `p2p_chat({ requests: [{ to, message }] })` tools. Outbound `deliverExternalChat` messages remind `gemini` members to reply using the `p2p-council` MCP `p2p_chat` tool.
- **Rationale**: `agy` has no `--append-system-prompt` flag; `--prompt-interactive` injects the council context on launch and leaves the session interactive for ongoing pane messages.

### 5. Variants Schema & Default Model Resolution
- **Choice**: Reuse the `{ model?: string, effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max' }` shape (same as `ClaudeVariantSchema`) for `GeminiVariantSchema` under `p2p_council.variants.gemini`, and add nested merging in `config-loader.ts`. Resolve default model/effort in `harness-defaults.util.ts` from `~/.gemini/antigravity-cli/settings.json` (`model`, `effort`).
- **Rationale**: `agy` natively accepts both `--model` and `--effort` (`low|medium|high|xhigh|max`), matching Claude's variant model cleanly and rejecting invalid effort values at config load time.

### 6. Generalizing `ExternalIdentity` & External Member Lifecycle
- **Choice**: Generalize `ExternalHarness = 'claude' | 'gemini'` and `ExternalIdentity = P2pIdentity & DetectedMux & { harness: ExternalHarness }`, replacing `'claude'`-specific checks in `isExternalIdentity`, `spawnExternalMember`, `removeExternalMember`, `deliverExternalChat`, and host-failover restoration. Track optional `settingsPath` alongside `configPath` on the host's external member record so cleanup deletes both files on kick, dead-pane removal, and clean shutdown (and `registry.remove` sweeps `.agy-settings` sidecars on dissolve; failover reconstructs `settingsPath` from `configPath`).

### 7. `[gemini]` Badge Gradient & Unified Variants Header
- **Choice**:
  - In `formatHarnessBadge` (`format.util.ts`), render `[gemini]` by iterating over `"[gemini]"` and colorizing character `i` with `GEMINI_BADGE_COLORS[i]` (`['#67B9F4', '#67B9F4', '#6DC694', '#9EC345', '#DBB131', '#F2922E', '#F0583B', '#8373B0']`).
  - Extract a small shared helper (or consistent renderer logic) for `p2p_ls` and `p2p_council` (`add`) to render:
    ```
    │ variants:
    │ [pi]: [default, ...]
    │ [claude]: [default, ...]   (or `none` when claude not enabled)
    │ [gemini]: [default, ...]   (or `none` when gemini not enabled)
    │
    ```
    keeping the badge colors intact while styling `variants:`, colons, and `none` in muted/dim theme tones.

## Risks / Trade-offs

- **One-time registration of `p2p-council` stdio entry in `~/.gemini/config/mcp_config.json`** → Non-council `agy` sessions will spawn the lightweight bridge process, which immediately responds to `initialize` and returns `tools: []` when `P2P_COUNCIL_MCP_CONFIG` is unset (zero tool clutter, zero network calls, zero startup errors).
- **Concurrent `ensureGeminiMcpBridge` writes across multiple councils** → Mitigated by lockfile-guarded atomic `0600` writes (with stale-lock recovery) and skipping rewrites when the `p2p-council` entry already matches the desired command/args.
- **Unresponsive `agy` pane or missing `agy` binary** → Handled by the existing spawn error / readiness timeout + liveness check path, which removes the member and cleans up its `0600` registry token file and temp settings file if the pane exits.
- **Unplanned host crash (SIGKILL)** → No Bearer tokens are ever stored in global `~/.gemini/config/mcp_config.json`. If a surviving Pi client promotes to host, it recovers the member's registry token file and continues serving `/mcp` on the same port; if the whole council dissolves, `registry.remove` sweeps both the token file and its `.agy-settings` sidecar.
