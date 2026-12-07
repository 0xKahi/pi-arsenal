# Design

## Context

See `proposal.md` for motivation. The `p2p_council` extension currently exposes four tools (`p2p_ls`, `p2p_send`, `p2p_ask`, `p2p_council`), broadcasts `membership_notice` steer messages on join/kick, and renders each tool and inbound message differently. `p2p_council` (`add`/`kick`) is gated on an active terminal multiplexer (`rex` or `tmux`), whereas messaging and listing (`p2p_chat`, `p2p_ls`) remain active in any connected session. External Claude members communicate via a stateless Streamable HTTP MCP server (`council-mcp-server.ts`) and receive outbound messages via multiplexer pane injection.

## Goals / Non-Goals

**Goals:**
- Consolidate peer messaging into one batched `p2p_chat` tool (`{ requests: [{ to, message, wait: boolean }] }`) and remove `p2p_ask` and `p2p_send` completely.
- Align external Claude MCP messaging on batched `p2p_chat({ requests: [{ to, message }] })` without `wait`.
- Remove join/kick `membership_notice` broadcasts and non-triggering `steer` chat delivery across protocol, state, and presentation.
- Establish one shared visual language across `p2p_chat`, `p2p_ls`, `p2p_council`, the status widget, and inbound council message boxes.

**Non-Goals:**
- Changing council networking topology, registry format, host-death promotion, or lineage-based kick permissions.
- Adding synchronous `wait: true` support for external Claude members.
- Retaining legacy `p2p_ask` or `p2p_send` tool stubs for historical session rendering.

## Decisions

### 1. Standalone `p2p_chat` instead of `p2p_council(action: "chat")`
- **Decision**: Keep messaging in a dedicated `p2p_chat` tool while `p2p_council` stays scoped to `add` and `kick`.
- **Rationale**: `p2p_council` is gated on `rex`/`tmux`, whereas peer messaging works in any connected terminal. Merging chat into `p2p_council` would either break non-mux messaging or expose unusable `add`/`kick` actions to models outside a multiplexer. A separate `p2p_chat` tool also keeps schemas tight and gives mixed sync/async messaging its own streaming TUI component.
- **Alternative considered**: Adding `action: "chat"` to `p2p_council` — rejected due to mux-gating conflict, polymorphic member schema bloat, and mismatched rendering lifecycles.

### 2. Two-mode `wait: boolean` instead of three-mode `notify | trigger | ask`
- **Decision**: Drop silent `triggerTurn: false` (`notify`/`steer`) sends and use `wait: boolean` per request entry (`true` = synchronous prompt RPC, `false` = fire-and-forget idle-batched turn on Pi or pane delivery on Claude).
- **Rationale**: Pi's `sendMessage(..., { triggerTurn: false, deliverAs: "steer" })` does not steer streaming turns — it only appends silently after the turn ends. Keeping idle-batched `triggerTurn: true` for `wait: false` prevents concurrent council traffic from interrupting in-progress agent turns, while `wait: boolean` avoids the polarity confusion of `async: boolean` and simplifies Claude's MCP `p2p_chat` schema to `{ requests: [{ to, message }] }`.
- **Alternative considered**: `mode: "notify" | "trigger" | "ask"` or `async: boolean` — rejected because `notify` has minimal real utility and `async` is easy to invert mentally.

### 3. Batch execution & output bounds in `p2p_chat`
- **Decision**: Reject empty batches and duplicate case-sensitive `to` targets atomically before dispatching any request (matching former `p2p_ask`). Dispatch all entries concurrently via `Promise.all`, preserving input order in snapshots and final output:
  - `wait: false`: resolves immediately upon WebSocket transport acceptance (Pi) or awaited pane submission (Claude), recording `delivery: "sent" | "pane"`.
  - `wait: true`: fails per-entry with a clear error directing callers to `wait: false` if target harness is not `"pi"`; otherwise calls `state.askPrompt`, recording `startedAt` and `elapsedMs` when settled.
  - Reuse fair-share line/byte output budgeting (`DEFAULT_MAX_LINES`, `DEFAULT_MAX_BYTES`) across `wait: true` replies so one oversized reply cannot crowd out sibling outcomes.
  - Capture target `harness` from the roster snapshot at dispatch time (defaulting to `"pi"` when unknown/missing) so TUI rows render the right badge even if a member disconnects mid-call.
- **MCP parity**: `council-mcp-server.ts` exposes `p2p_chat({ requests: [{ to, message }] })`, rejects empty or duplicate-target batches atomically, dispatches entries concurrently via `sendMcpChat`, and returns an ordered per-target summary.

### 4. Remove `membership_notice` and `steer` inbound paths
- **Decision**: Remove `membership_notice` from `protocol.types.ts`, remove `broadcastMembershipNotice`, `deliverMembershipNotice`, and `deliverSteer` from `p2p-council-state.ts` and `p2p-council.extension.ts`, and simplify `ChatMsg` / `sendChat` to always use idle-batched `triggerTurn: true` delivery (keeping `triggerTurn` optional or removed on `ChatMsg` as appropriate for clean protocol typing).
- **Rationale**: `p2p_ls` is the source of truth for membership, and `roster_update` keeps the status widget live.

### 5. Shared harness badge & unified TUI components
- **Decision**: Add a shared `formatHarnessBadge(harness)` helper (e.g., in `src/extensions/p2p-council/format.util.ts`) using `@0xkahi/cli-dye`:
  - `pi`: `[` (`#4D9ABF`) + `p` (`#F09082`) + `i` (`#F1BE58`) + `]` (`#4D9ABF`)
  - `claude`: `[claude]` (`#D97757`)
- **Tool renderers**:
  - All three tools (`p2p_chat`, `p2p_ls`, `p2p_council`) return an empty `Container` from `renderCall()` and render a unified `spawn`-style tree in `renderResult()` where status symbols (`✓`, `✗`, spinner) are colored separately from the agent name.
  - `p2p_chat`: header `p2p_chat (<N>)`; rows show `<icon> <name> [<harness>] · <elapsed> · ↩ replied` (`wait: true` done), `<spinner> <name> [<harness>] · <elapsed>` (`wait: true` pending), `<icon> <name> [<harness>] ·  sent` (`wait: false` done), or `<icon> <name> [<harness>] · <error>` (failed); footer splits into `↩ <replies/failures/pending>` (omitted if no `wait: true` entries) and ` <N> sent` (omitted if 0 sent). Live spinner timer updates every `SPINNER_INTERVAL_MS` (80ms) and recomputes elapsed time while any `wait: true` entry is pending.
  - `p2p_council`: header `p2p_council · <action>` with `<action>` in `theme.fg('syntaxString', action)`; `add` includes `│ pi_variants: [...]` (and `│ claude_variants: [...]` when Claude is enabled), member rows `<icon> <name> [<harness>] (<variant>)`, and footer ` <N> successful · <M> failed`; `kick` populates `harness` on `ManageMemberResult` before member removal, renders `<icon> <name> [<harness>]`, and footer ` <N> successful · <M> failed`.
  - `p2p_ls`: header `p2p_ls · <council>`, variant header lines (`│ pi_variants: [...]`, and `│ claude_variants: [...]` when Claude is enabled), member rows `<name> [<harness>] (you) · <variant> · <status>`. Include `variant` on `P2pLsMember` and in `formatOutput`.
- **Status widget (`P2PWidgetController`)**: Insert the aligned harness badge column between the status dot and agent name (`● [pi] name model [----] 2%`), accounting for badge visible width in `resolveLayout`.
- **Inbound message box (`communication-presentation.ts`)**: Render inbound `batch` and `remote_prompt` messages inside a width-aware rounded border box (`╭─ p2p-council · <N> message(s) ───╮` ... `╰───╯`) with `│` vertical borders and `⎸@<sender>` (with `[awaiting]` for `remote_prompt`) and `⎸<line>` content rows, soft-wrapping content inside the box width (5-line preview collapsed, full text expanded). Update `formatRemotePrompt` to instruct peers not to use `p2p_chat` to answer.

## Risks / Trade-offs

- **[Breaking tool rename for existing transcripts]** → Restored sessions containing historical `p2p_ask` / `p2p_send` calls will fall back to Pi's default tool renderer rather than custom renderers. Accepted per explicit user decision to remove old tools cleanly without stubs.
- **[Nerd Font glyphs in tool footers]** → ``, ``, `` require a Nerd Font, matching existing `CACHE_GLYPHS` in `src/libs/tui-glyphs.ts`. Plain Unicode `✓`, `✗`, `↩`, and box-drawing characters remain standard.
- **[Widget width on narrow terminals]** → Adding the `[pi]` / `[claude]` badge column adds 4–8 columns per row. `resolveLayout` will treat the badge width explicitly and degrade gaps, context bar, model, and name gracefully before dropping columns so lines never overflow.
- **[Kick harness attribution]** → `kick` must capture each target's `harness` from the roster/external map *before* removing the member so `ManageMemberResult.harness` is always populated for rendering.
