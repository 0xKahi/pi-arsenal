# Proposal

## Why

Council users can delegate to Claude Code and Gemini panes but cannot add an interactive Codex CLI session as a member. Native HTTP MCP support lets Codex join without a global bridge or changes to the user's permission settings.

## What Changes

- Allow opt-in `codex` members in Rex and tmux with optional model and effort variants. Inherit Codex defaults, sandbox and approval policy; do not select profiles.
- Give each member private, invocation-scoped council MCP access, role and Pi guidance, asynchronous pane messages, and the existing external lifecycle including host promotion. Run outside the shared daemon and refuse recovery without valid member credentials.
- Show Codex in Setup, roster views, tools and widget using the pi-qol emerald badge and icon.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `p2p-council-config`: Accept Codex and merge named variants.
- `p2p-council-agent-management`: Launch interactive Codex, authenticate, deliver messages and clean up.
- `p2p-council-networking`: Propagate and recover Codex clients without election eligibility.
- `p2p-council-command`: Show Codex settings and member details.
- `p2p-council-tools`: Expose Codex in schemas, listings, chat and tool rendering.
- `p2p-council-status-widget`: Render the Codex image and text fallback.

## Impact

Adds a Node-compatible TOML dependency (`smol-toml`) for display defaults and a packaged launcher. Updates the published configuration schema, council assignment prompt, council protocol and tool types, host launch handling, terminal UI, tests and documentation. Only users enabling Codex need an installed, authenticated Codex CLI. No runtime dependency on pi-qol or changes to existing harness launch policies.
