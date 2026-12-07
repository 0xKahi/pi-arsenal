# Proposal

## Why

The `p2p_council` extension currently splits peer messaging across `p2p_send` and `p2p_ask`, broadcasts redundant join/kick steer notices even though agents already inspect membership with `p2p_ls`, and renders each p2p tool and inbound message with inconsistent layouts. Merging peer messaging into a single batched `p2p_chat` tool, removing join/kick steer notices, and unifying the TUI visual language across tools, inbound messages, and the status widget simplifies both agent tool-calling and human readability.

## What Changes

- **BREAKING**: Remove `p2p_ask` and `p2p_send` tools cleanly (no legacy stubs) and replace them with a single batched `p2p_chat({ requests: [{ to, message, wait: boolean }] })` tool.
  - `wait: true` runs a synchronous prompt RPC to an idle Pi peer, tracks live and final elapsed time, enforces bounded fair-share output limits, and rejects external harnesses per-entry without blocking sibling entries.
  - `wait: false` performs fire-and-forget delivery: idle-batched `triggerTurn: true` delivery for Pi peers and pane submission for external Claude peers (removing non-triggering `steer` / `triggerTurn: false` sends).
  - Duplicate `to` targets within a single `p2p_chat` batch are rejected atomically before dispatching any request.
- **BREAKING**: Switch the host Streamable HTTP MCP endpoint for external Claude members from `p2p_send` to `p2p_chat({ requests: [{ to, message }] })` (matching the batch shape without `wait`), and update Claude's system prompt and pane-delivery reply reminder accordingly.
- **BREAKING**: Remove council join and kick `membership_notice` steer broadcasts (`protocol.types.ts`, `p2p-council-state.ts`, `p2p-council.extension.ts`).
- Unify TUI rendering across `p2p_chat`, `p2p_council`, `p2p_ls`, and the status widget:
  - Introduce shared colored harness badges (`[pi]` with `[` `#4D9ABF`, `p` `#F09082`, `i` `#F1BE58`, `]` `#4D9ABF`; `[claude]` with `#D97757`) across all three tools and the status widget.
  - Render `p2p_chat`, `p2p_council`, and `p2p_ls` with a cohesive `spawn`-style tree layout where status icons (`✓` / `✗` / spinner) are colored separately from the agent name, `p2p_council` highlights `add`/`kick` actions with `syntaxString` and shows variant headers on `add`, `p2p_ls` shows variant headers and per-member harness/variant/status, and `p2p_chat` displays per-entry elapsed time and split reply/sent footers.
  - Render inbound `p2p_chat` messages in a rounded box (`╭─ p2p-council · N message(s) ─╮` ... `╰──╯`) with `⎸@sender [awaiting]` (for `wait: true` remote prompts) and `⎸<message>` lines.
  - Include the harness badge between the status dot and agent name in the status widget.

## Capabilities

### New Capabilities

### Modified Capabilities
- `p2p-council-tools`: Replace `p2p_send` and `p2p_ask` with `p2p_chat`, update tool activation/gating and prompt guidelines for the 3-tool surface (`p2p_chat`, `p2p_ls`, `p2p_council`), unify TUI tool rendering with colored harness badges and `spawn`-style trees, and update inbound message presentation to the rounded-box format without steer or membership notices.
- `p2p-council-networking`: Remove `membership_notice` join/kick steer broadcasts from the council protocol and state handling, and simplify inbound chat delivery to idle-batched turns (removing non-triggering steer chat delivery).
- `p2p-council-agent-management`: Switch external Claude MCP from `p2p_send` to batched `p2p_chat({ requests: [{ to, message }] })`, update Claude pane-delivery reply reminders and system prompt, remove kick-notice broadcast from the kick requirement, and ensure kick results include member harness metadata.
- `p2p-council-status-widget`: Display the colored `[pi]` / `[claude]` harness badge between the status dot and agent name in each member row and account for it in responsive width-budget layout.

## Impact

- **Extension tools**: Remove `src/extensions/p2p-council/tools/p2p-ask.tool.ts` and `src/extensions/p2p-council/tools/p2p-send.tool.ts`; add `src/extensions/p2p-council/tools/p2p-chat.tool.ts`; update `p2p-council.tool.ts`, `p2p-ls.tool.ts`, and `p2p-council.extension.ts`.
- **Protocol, state, MCP, and presentation**: Update `protocol.types.ts`, `p2p-council-state.ts`, `council-mcp-server.ts`, `communication-presentation.ts`, `widget/status-widget-controller.ts`, and `src/libs/tui-glyphs.ts` (or a shared p2p harness badge helper).
- **Prompts, docs, and tests**: Update `prompts/p2p_council/council-assign.md`, `docs/p2p-council.md`, and the `test/extensions/p2p-council/**` test suite.
