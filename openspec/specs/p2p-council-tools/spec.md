## Purpose

Defines the agent-facing tools for pi-to-pi communication over a connected council: fire-and-forget messaging, synchronous prompt RPC, and member listing.

## Requirements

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

### Requirement: p2p output bounds

The system SHALL keep collapsed `p2p_chat` batch displays and collapsed inbound message previews bounded and SHALL bound the combined model-facing output of a `p2p_chat` batch to Pi's standard tool-output line and byte limits. Reply text retained for user-facing expanded rendering SHALL use the same bounded representation rather than preserving hidden unbounded copies. Truncation SHALL remain explicit and SHALL allocate bounded space across batch outcomes so one oversized reply does not consume the entire reply budget without representing other outcomes.

#### Scenario: Long call argument in collapsed view
- **WHEN** a `p2p_chat` request contains a long outbound message
- **THEN** the collapsed `p2p_chat` result omits message and reply bodies entirely, and expanded mode provides the complete soft-wrapped outbound message

#### Scenario: Expanded batch prompt wrapping
- **WHEN** an expanded `p2p_chat` batch contains a message wider than the available terminal width
- **THEN** the complete message is soft-wrapped within the available width without exceeding it

#### Scenario: Oversized remote reply
- **WHEN** one or more `wait: true` replies cause the batch's combined output to exceed Pi's standard line or byte limit
- **THEN** the caller receives an attributed bounded representation of the batch with explicit truncation notices, other outcomes remain represented within the available budget, and no unbounded full reply is retained only in result details

### Requirement: Tool activation gated on council connection

`p2p_chat` and `p2p_ls` SHALL be active only while the extension is enabled and connected to a council. `p2p_council` SHALL additionally require `rex` (`$REX_BLOCK`) or `tmux` (`$TMUX`). Inactive tools SHALL be absent from the model's tool list and system prompt while remaining registered so restored history still renders them.

#### Scenario: Fresh session with no council connection
- **WHEN** a session starts with `p2p_council.enabled: true` and the process holds no council connection
- **THEN** `p2p_chat`, `p2p_ls`, and `p2p_council` are not offered to the model and no p2p tool text appears in the system prompt

#### Scenario: Connected without tmux or rex
- **WHEN** a session is connected to a council outside both `tmux` and `rex`
- **THEN** `p2p_chat` and `p2p_ls` are active, while `p2p_council` remains inactive and absent from the model's tool list

#### Scenario: Connected inside tmux or rex
- **WHEN** a session is connected to a council inside `tmux` or `rex`
- **THEN** `p2p_chat`, `p2p_ls`, and `p2p_council` are all active

#### Scenario: Restored history renders while tools are inactive
- **WHEN** a session restores history containing prior `p2p_chat`, `p2p_ls`, or `p2p_council` tool calls and no council connection exists
- **THEN** those tool calls render with their own renderers rather than Pi's fallback rendering, while the tools stay inactive

#### Scenario: Disabled feature
- **WHEN** a session starts with `p2p_council.enabled: false`
- **THEN** all p2p tools are inactive regardless of any connection state

### Requirement: Tool activation follows user connection actions

Joining or creating a council (including via CLI auto-join flags) SHALL activate the eligible p2p tools (`p2p_chat`, `p2p_ls`, and `p2p_council` when in `rex`/`tmux`), and manually disconnecting from a council SHALL deactivate them. Automatic connection churn such as host-loss promotion SHALL NOT deactivate them.

#### Scenario: User creates a council
- **WHEN** the user creates a council from the `/p2p-council` modal and hosting starts successfully
- **THEN** the eligible p2p tools become available to the model without requiring a new session

#### Scenario: User joins a council
- **WHEN** the user joins an existing council from the `/p2p-council` modal and the join succeeds
- **THEN** the eligible p2p tools become available to the model without requiring a new session

#### Scenario: User disconnects
- **WHEN** the user disconnects from the connected council in the `/p2p-council` modal
- **THEN** all p2p tools are withdrawn from the model and their prompt text is removed

#### Scenario: Failed join leaves tools inactive
- **WHEN** the user attempts to join a council and the connection fails
- **THEN** the tools remain inactive

#### Scenario: Host loss during promotion
- **WHEN** a connected client loses its host and the extension is retrying the connection or promoting itself to host
- **THEN** the tools remain active throughout, because the user did not disconnect

### Requirement: Connection state reconciled at session start

On every session start the extension SHALL reconcile tool activation against the current enablement, connection state, and multiplexer availability (`rex`/`tmux`), so preserved connections and CLI auto-joined sessions expose the exact set of eligible tools.

#### Scenario: Preserved connection across session replacement
- **WHEN** a session is reloaded, forked, resumed, or replaced while the process-scoped council connection is live
- **THEN** the new session offers the eligible p2p tools without the user reconnecting

#### Scenario: Session start without a connection
- **WHEN** a session starts while the process holds no council connection
- **THEN** no p2p tools are offered, even if the host runtime pre-activated all extension tools during startup

### Requirement: Tool behavior while disconnected

While the extension is active, all three tools (`p2p_chat`, `p2p_ls`, `p2p_council`) SHALL remain registered. An invocation without a connection SHALL return a non-throwing error directing the caller to `/p2p-council`, including during reconnection or promotion. Outside `rex` and `tmux`, `p2p_council` SHALL stay inactive; a restored-history invocation while connected SHALL return a non-throwing error explaining the multiplexer requirement.

#### Scenario: Tool called while disconnected
- **WHEN** `p2p_chat`, `p2p_ls`, or `p2p_council` is invoked and the session is not connected to any council
- **THEN** the tool returns an error result indicating no council connection and referencing `/p2p-council`

#### Scenario: Restored management call outside a supported multiplexer
- **WHEN** a connected session invokes `p2p_council` from restored history outside both `rex` and `tmux`
- **THEN** the tool returns an error explaining the multiplexer requirement without throwing or becoming active

#### Scenario: Connection ends while a call is in flight
- **WHEN** the user disconnects while a p2p tool call issued earlier in the same turn is still executing
- **THEN** the call resolves with the no-connection error result instead of failing the turn

### Requirement: p2p_council tool schema and rendering

The system SHALL provide a `p2p_council` tool accepting `action: "add" | "kick"` and a non-empty `members` array, with a unified `spawn`-style TUI renderer displaying `p2p_council · <action>` (`<action>` in `syntaxString`), colored harness badges, variant headers on `add`, separate tick/name coloring, action-specific summary footers (`` for `add`, `` for `kick`), and full details when expanded.

#### Scenario: Rendering add and kick results
- **WHEN** `p2p_council(action: "add", ...)` or `p2p_council(action: "kick", ...)` completes in TUI mode
- **THEN** the collapsed result shows `p2p_council · <action>`, variant headers for `add`, per-member tree rows with `✓` or `✗` and colored harness badges, and the action-specific footer, while expanded mode shows full per-member details or error reasons

#### Scenario: Manage Codex
- **WHEN** an agent specifies harness codex on add or kicks an eligible Codex member
- **THEN** the tool accepts the harness and reports each member's outcome and harness

### Requirement: Concise p2p tool prompt guidelines

Every p2p tool (`p2p_ls`, `p2p_chat`, `p2p_council`) SHALL define a clear `description` (covering key parameter semantics and defaults, such as `wait: true` for idle Pi peers vs `wait: false` on any harness), a concise single-line `promptSnippet`, and short, action-oriented `promptGuidelines` (modeled on `multiverse` `spawn` tool guidelines) that state when to use each tool, key constraints (e.g., unique batch targets and `wait: true` vs `wait: false` semantics for `p2p_chat`, `wait: false`-only for external harnesses, `p2p_ls` for checking members/variants/kick permissions), and avoid redundant prose.

#### Scenario: Guidelines stay concise and non-overlapping
- **WHEN** a connected Pi session builds its system prompt with active p2p tools
- **THEN** each active p2p tool contributes a concise `promptSnippet` and brief bulleted `promptGuidelines` consistent with `multiverse` tool conventions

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

### Requirement: p2p_chat inbound message presentation

The system SHALL represent inbound `p2p_chat` batch messages and remote prompts with structured metadata for user rendering while keeping provenance in model-facing text. The TUI SHALL render inbound `p2p_chat` messages inside a rounded border box (`╭─ p2p-council · <N> message(s) ─╮` ... `╰──╯`) with `⎸@<sender>` lines (appending `[awaiting]` for `wait: true` remote prompts) and `⎸<message>` lines without adding decorative formatting to model-facing text.

#### Scenario: Triggering batch presentation
- **WHEN** one or more queued `p2p_chat(wait: false)` peer messages trigger a turn after the recipient becomes idle
- **THEN** the TUI renders a rounded `p2p-council` box showing the message count and each `⎸@<sender>` with its message preview (full text when expanded), and the model-facing text identifies the sender of every item

#### Scenario: Remote prompt presentation
- **WHEN** an idle member accepts a `p2p_chat(wait: true)` request
- **THEN** the TUI renders a rounded `p2p-council` box with `⎸@<sender> [awaiting]` and the prompt content, and the model-facing text identifies the requester and notes that the final reply is returned automatically without calling `p2p_chat`

### Requirement: Structured codemode output for p2p tools

`p2p_ls`, `p2p_chat`, and `p2p_council` SHALL remain default direct-exposed extension tools so dynamic connection and multiplexer activation gating continues to apply, and SHALL declare an `outputSchema` and return matching `structuredContent` alongside formatted text so codemode scripts can inspect roster entries, permissions, per-target delivery or reply outcomes, and per-member management results without parsing text.

#### Scenario: Codemode script reads structured roster from p2p_ls
- **WHEN** a codemode script invokes `tools.p2p_ls({})` while connected to a council
- **THEN** the tool returns `structuredContent` matching its `outputSchema` containing the council name, caller role, allowed harnesses and variants, and per-member `name`, `isSelf`, `role`, `harness`, `variant`, `cwd`, `status`, and `canKick` fields

#### Scenario: Codemode script branches on structured p2p_chat and p2p_council outcomes
- **WHEN** a codemode script invokes `tools.p2p_chat(...)` or `tools.p2p_council(...)` while active
- **THEN** each tool returns `structuredContent` matching its `outputSchema` with ordered per-target or per-member status, reply or metadata fields, and error reasons alongside the formatted text output

#### Scenario: Inactive p2p tools remain gated in codemode
- **WHEN** a session is disconnected from any council (or outside `rex` and `tmux` for `p2p_council`)
- **THEN** the inactive p2p tools remain excluded from active tool exposure rather than being exposed via `codemode` or `deferred` bypass

### Requirement: p2p_chat batch size bound

`p2p_chat` SHALL bound its `requests` array to at most 20 entries and SHALL reject calls exceeding that limit before dispatching any requests.

#### Scenario: Batch size cap is enforced
- **WHEN** `p2p_chat` is called with more than 20 entries in `requests`
- **THEN** input validation rejects the call before dispatching any requests
