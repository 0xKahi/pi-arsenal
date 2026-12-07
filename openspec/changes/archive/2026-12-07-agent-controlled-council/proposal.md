# Proposal

## Why

Today, `p2p_council` requires users to manually open new terminal panes, launch agents, and join each session through `/p2p-council`. Giving connected council agents the ability to dynamically add and kick members (both Pi and Claude) in `rex` or `tmux` panes—using user-defined model variants and clear lineage rules—turns a static peer chat into a self-organizing multi-agent council while keeping the TUI and modal surfaces clear and ergonomic.

## What Changes

- **Agent-managed council membership (`p2p_council` tool)**: Add a new `p2p_council` tool supporting `action: 'add'` and `action: 'kick'` with batch `members[]`, active only while connected to a council inside `rex` or `tmux`.
- **Host-routed pane orchestration & layout**: Route `add`/`kick` requests through the council host. The first spawned member opens a vertical split to the right; subsequent spawned members split horizontally below the last live spawned pane. Kicking a member closes its pane and enforces a strict lineage hierarchy (`lineage.includes(caller)`).
- **Pi CLI auto-join flags**: Register Pi CLI flags (`--council`, `--council-member-name`, `--council-member-role`, plus internal lineage/pane metadata) and pass variant model/provider/thinking flags so newly spawned Pi panes join automatically.
- **External Claude harness integration via host MCP**: Attach a stateless Streamable HTTP MCP endpoint (`POST /mcp`) to the council host's existing `http.Server` (exposing `p2p_ls` and `p2p_send` only), spawn Claude panes with additive `--mcp-config`, `--allowedTools "mcp__p2p-council__*"`, `--append-system-prompt`, and variant `--model`/`--effort` flags, deliver outbound `p2p_send` messages via `rex send` / `tmux send-keys`, and reject `p2p_ask` for external harnesses.
- **Variants & external harnesses config**: Extend `p2p_council` config with `externalHarnesses` (default `[]`) and `variants.pi` / `variants.claude` model definitions, merging nested variant maps across global and trusted-project configs.
- **Unified `role` & membership notices**: Unify member `role` (with `.arsenal/p2p-role.yml` `role`/`description` as default prefill) across identity, protocol, tools, and UI. Broadcast `triggerTurn: false` steer notices to other members on member join (manual or agent-added) and kick, rendered with the same quote-gutter style as `p2p_send`/`p2p_ask`.
- **Upgraded `p2p_ls` & concise tool prompt guidelines**: Expand `p2p_ls` to report `Your Role`, allowed harnesses, allowed Pi/Claude variants, and per-member `role`, `harness`, `cwd`, and `can_kick`, with a compact `spawn`-inspired tree renderer. Rewrite `promptSnippet` and `promptGuidelines` across all p2p tools to be concise like `multiverse` tools.
- **Modal upgrades (`/p2p-council`)**:
  - Add a mini-vim role editor step (empty string allowed) after member name on create and join.
  - Add a `Setup` tab showing `p2p_council` status (`disabled (requires tmux or rex terminal)` when unavailable), allowed harnesses, and configured variants.
  - Rework the Council Detail view into a `PresetsTab`-style selectable list (`> [Join/Leave]`, `> [member_name]` with `model`, `harness`, `cwd`, `type`, `role` truncated or `"no role defined"`, and `Enter` on a member pushing a full member detail view).

## Capabilities

### New Capabilities
- `p2p-council-agent-management`: Agent-driven member spawning and kicking (`p2p_council` tool), lineage-based kick permissions, `rex`/`tmux` pane lifecycle and column layout, Pi CLI auto-join flags (including prompt-free startup for spawned Pi sessions), and external Claude harness lifecycle via host Streamable HTTP MCP and multiplexer delivery.

### Modified Capabilities
- `p2p-council-config`: Add `externalHarnesses` and `variants` (`pi`, `claude`) to `p2p_council` configuration schema, JSON schema generation, and config-loader merging.
- `p2p-council-networking`: Unify overridable member `role` in `P2pIdentity`, add `harness`, `variant`, `lineage`, and pane metadata, add host-routed management RPCs, host `/mcp` HTTP endpoint, and `triggerTurn: false` join/kick notices.
- `p2p-council-tools`: Register and gate `p2p_council`, upgrade `p2p_ls` output and rendering, adapt `p2p_send` and `p2p_ask` for external harnesses, render join/kick notices, and rewrite concise tool prompt guidelines.
- `p2p-council-command`: Add mini-vim role step to create/join flows, add the `Setup` tab, and rework Council Detail into a selectable list with member drill-down.

## Impact

- **Config & Schemas**: `src/schemas/p2p-council.config.schema.ts`, `src/schemas/config.schema.ts`, `src/config/config-loader.ts`, `assets/config.schema.json`.
- **P2P Core & Protocol**: `src/extensions/p2p-council/protocol.types.ts`, `p2p-council-state.ts`, `p2p-council.extension.ts`, `identity.util.ts`, `communication-presentation.ts`, plus new modules for multiplexer (`rex`/`tmux`) control, pane layout, external member management, and host Streamable HTTP MCP.
- **Tools**: `src/extensions/p2p-council/tools/p2p-ls.tool.ts`, `p2p-send.tool.ts`, `p2p-ask.tool.ts`, plus new `p2p-council.tool.ts`.
- **Modal**: `src/extensions/p2p-council/modal/open-p2p-council-modal.ts`, `council-detail-layer.ts`, `member-name-layer.ts`, plus new role-editor layer, member-detail layer, and setup tab.
- **Tests & Docs**: Unit and integration tests under `test/extensions/p2p-council/` and `test/config/`, plus `docs/p2p-council.md` and `README.md`.
