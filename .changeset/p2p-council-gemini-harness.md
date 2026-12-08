---
"@0xkahi/pi-arsenal": minor
---

Add Antigravity (`agy`) as a first-class `"gemini"` external harness in `p2p_council`:

- Support `"gemini"` in `p2p_council.externalHarnesses` and `p2p_council.variants.gemini` (`model`, `effort`) with nested config merging and default model resolution from `~/.gemini/antigravity-cli/settings.json`.
- Spawn and manage `gemini` council members via a single shared `p2p-council` stdio-to-HTTP MCP bridge (`~/.arsenal/gemini-mcp-bridge.ts`) registered in `~/.gemini/config/mcp_config.json`, isolating per-member Bearer credentials through per-pane `P2P_COUNCIL_MCP_CONFIG` files and session-scoped `agy --settings` files.
- Add the eight-stop `[gemini]` gradient badge in `formatHarnessBadge`, unify the `p2p_ls` and `p2p_council` (`add`) TUI `variants:` headers with colored harness badges (`[pi]`, `[claude]`, `[gemini]`), and display Gemini variants in the `/p2p-council` `Setup` tab.
