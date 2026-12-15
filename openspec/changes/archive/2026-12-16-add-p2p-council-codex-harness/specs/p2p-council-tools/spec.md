# Spec Delta

## MODIFIED Requirements

### Requirement: p2p_ls member listing

`p2p_ls` SHALL list the connected council's name, caller role, allowed harnesses, allowed Pi/Claude/Gemini/Codex variants (always including `default` for enabled harnesses), and per-member `name`, `isSelf`, `role`, `harness`, `variant`, `cwd`, `status`, and `can_kick`. Output SHALL omit model, context usage, context bars, and connection type. Its TUI renderer SHALL show a compact `spawn`-style tree with badge-labeled variant headers and colored harness badges when collapsed and full structured output when expanded.

#### Scenario: Listing members
- **WHEN** `p2p_ls` is called while connected to a council with `claude` and `gemini` enabled, configured Pi/Claude/Gemini variants, and members `agent1` (self), `agent2` (added by `agent1`), `claude-rev` (added by `agent2`), and `gem-rev` (added by `agent1`)
- **THEN** the result includes `Your Role`, `allowed harnesses: pi, claude, gemini`, `allowed_pi_variants`, `allowed_claude_variants`, `allowed_gemini_variants`, and each member's `name`, `role`, `harness`, `variant`, `cwd`, and `can_kick` (`true` for `agent2`, `claude-rev`, and `gem-rev`, `false` for `agent1`)

#### Scenario: Listing as a client
- **WHEN** `p2p_ls` is called by a client in a council with one host and two clients
- **THEN** all members are listed without network connection classifications, and only the calling client is marked as the local member

#### Scenario: Listing as the host
- **WHEN** `p2p_ls` is called by the council host with connected clients
- **THEN** all members are listed without network connection classifications, and only the calling host is marked as the local member

#### Scenario: Structured member connection type
- **WHEN** `p2p_ls` returns structured member details
- **THEN** every member omits `connectionType`

#### Scenario: Listing structured member details
- **WHEN** `p2p_ls` returns structured member details
- **THEN** each member exposes `name`, `isSelf`, `harness`, `canKick`, and available `variant`, `status`, `role`, and `cwd` fields, and omits `model`, `context`, and `connectionType`

#### Scenario: Listing omits diagnostics
- **WHEN** roster identities contain model and context data and network connection classifications
- **THEN** the `p2p_ls` human-readable output contains none of those diagnostics or context progress bars

#### Scenario: Collapsed and expanded tree rendering
- **WHEN** a `p2p_ls` result is rendered in TUI mode
- **THEN** collapsed mode displays `p2p_ls · <council>`, the `variants:` header with `[pi]`, `[claude]`, `[gemini]`, and `[codex]` badge lines (showing `[default, ...]` for enabled harnesses and `none` for disabled external harnesses) followed by a blank `│` separator line, and tree rows for each member with colored harness badges, variant, and status, and expanded mode additionally displays the full structured text output

#### Scenario: Codex discovery
- **WHEN** Codex is enabled
- **THEN** the text line `allowed_codex_variants` and structured array `allowedCodexVariants` include default and configured names

#### Scenario: Disabled Codex and older history
- **WHEN** Codex is disabled
- **THEN** p2p_ls omits the text line and returns `allowedCodexVariants: []`, while p2p_council may omit the optional array
- **AND** restored results from either tool lacking this field render without errors or inferred Codex availability

### Requirement: p2p_council tool schema and rendering

The system SHALL provide a `p2p_council` tool accepting `action: "add" | "kick"` and a non-empty `members` array, with a unified `spawn`-style TUI renderer displaying `p2p_council · <action>` (`<action>` in `syntaxString`), colored harness badges, variant headers on `add`, separate tick/name coloring, action-specific summary footers (`` for `add`, `` for `kick`), and full details when expanded.

#### Scenario: Rendering add and kick results
- **WHEN** `p2p_council(action: "add", ...)` or `p2p_council(action: "kick", ...)` completes in TUI mode
- **THEN** the collapsed result shows `p2p_council · <action>`, variant headers for `add`, per-member tree rows with `✓` or `✗` and colored harness badges, and the action-specific footer, while expanded mode shows full per-member details or error reasons

#### Scenario: Manage Codex
- **WHEN** an agent specifies harness codex on add or kicks an eligible Codex member
- **THEN** the tool accepts the harness and reports each member's outcome and harness

### Requirement: p2p_chat unified batched peer messaging

The system SHALL provide a `p2p_chat` tool accepting a non-empty ordered `requests` array of `{ to, message, wait: boolean }` entries with unique case-sensitive `to` targets, rejecting duplicates atomically before dispatch. `wait: false` entries SHALL perform fire-and-forget delivery (idle-batched turns for Pi; pane submission for external harnesses such as Claude, Gemini and Codex). `wait: true` entries SHALL run concurrent synchronous prompt RPCs against idle Pi peers, reject external harnesses per-entry, and preserve input order.

#### Scenario: Mixed batch with wait and fire-and-forget requests
- **WHEN** `p2p_chat` is called with `{ to: "agent1", message: "Summarize auth", wait: true }` and `{ to: "agent2", message: "Run tests", wait: false }`
- **THEN** `agent2` settles immediately upon transport acceptance or pane submission while `agent1` remains pending until its reply arrives, and final results preserve request order

#### Scenario: Duplicate target rejection is atomic
- **WHEN** two or more entries in one `p2p_chat` batch name the same case-sensitive target
- **THEN** the tool returns a non-throwing validation error naming the duplicate target and dispatches none of the requests

#### Scenario: Fire-and-forget to a busy Pi peer batches until idle
- **WHEN** `p2p_chat` sends a `wait: false` entry to a Pi peer that is mid-turn
- **THEN** the message is queued and delivered as a new turn once the peer becomes idle, batched with any other queued messages and textually attributed to its sender

#### Scenario: Fire-and-forget to an external Claude pane
- **WHEN** `p2p_chat` sends a `wait: false` entry targeting an external Claude member
- **THEN** the host submits the attributed message to the Claude pane and reports confirmed pane delivery or a delivery error without claiming Claude read or processed it

#### Scenario: Fire-and-forget to an external Gemini pane
- **WHEN** `p2p_chat` sends a `wait: false` entry targeting an external Gemini member
- **THEN** the host submits the attributed message to the Gemini (`agy`) pane and reports confirmed pane delivery or a delivery error without claiming Gemini read or processed it

#### Scenario: Synchronous wait rejects external harnesses per entry
- **WHEN** a `p2p_chat` batch includes a `wait: true` entry for an external harness member such as `"claude"` or `"gemini"` alongside a valid Pi entry
- **THEN** the external-harness entry fails with a clear error directing the caller to use `wait: false`, while sibling Pi entries complete normally

#### Scenario: Busy, missing, timed-out, or aborted wait entries
- **WHEN** a `wait: true` entry targets a busy, missing, or disconnected peer, hits inactivity or ceiling timeout, or is aborted
- **THEN** that entry settles with an attributed normalized error without preventing sibling entries from completing

#### Scenario: Mixed wait modes
- **WHEN** a batch requests synchronous replies from Codex and an idle Pi member
- **THEN** only the Codex entry rejects wait: true and the Pi request proceeds in the usual result order

### Requirement: Unified p2p TUI tool rendering and harness badges

All p2p tools (`p2p_chat`, `p2p_ls`, `p2p_council`) SHALL render in TUI mode using a unified `spawn`-style tree layout with colored harness badges (`[pi]` with `[` `#4D9ABF`, `p` `#F09082`, `i` `#F1BE58`, `]` `#4D9ABF`; `[claude]` with `#D97757`; `[gemini]` with the eight-stop Antigravity (`agy`) icon gradient `#67B9F4`, `#67B9F4`, `#6DC694`, `#9EC345`, `#DBB131`, `#F2922E`, `#F0583B`, `#8373B0` mapped in order to `[`, `g`, `e`, `m`, `i`, `n`, `i`, `]`; `[codex]` with `#10B981`) and status symbols (`✓`, `✗`, or animated spinner) colored separately from the agent name.

#### Scenario: p2p_chat live and completed rendering
- **WHEN** `p2p_chat` executes in TUI mode with mixed `wait: true` and `wait: false` entries
- **THEN** collapsed rendering shows `p2p_chat (<N>)`, one tree row per target with its harness badge, live or final elapsed time and `↩ replied` for `wait: true` rows, ` sent` for `wait: false` rows, and separate footer lines for reply/pending/failure (`↩`) and sent (``) counts
- **AND** expanded rendering additionally shows each wrapped outbound message under its tree row and each settled reply or error below the footer

#### Scenario: p2p_ls unified rendering
- **WHEN** `p2p_ls` renders in TUI mode with `claude` enabled and both `gemini` and `codex` disabled
- **THEN** collapsed mode displays `p2p_ls · <council>`, a `│ variants:` line followed by `│ [pi]: [...]`, `│ [claude]: [...]`, `│ [gemini]: none`, `│ [codex]: none`, a blank `│` separator line, and tree rows showing `<name> [<harness>] (you) · <variant> · <status>`, while expanded mode also shows the full structured text output

#### Scenario: p2p_council unified add and kick rendering
- **WHEN** `p2p_council(action: "add", ...)` or `p2p_council(action: "kick", ...)` completes in TUI mode
- **THEN** the heading renders `p2p_council · <action>` with `<action>` in `syntaxString` color, `add` displays the `│ variants:` block with `[pi]`, `[claude]`, `[gemini]`, and `[codex]` badge lines (showing `none` for disabled external harnesses) and a blank `│` separator line before the tree, `(<variant>)` per member, and a ` <N> successful · <M> failed` footer, `kick` displays each member's `[<harness>]` badge and a ` <N> successful · <M> failed` footer, and expanded mode shows full per-member metadata or errors
