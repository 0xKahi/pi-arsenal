## Purpose

Defines the agent-facing tools for pi-to-pi communication over a connected council: fire-and-forget messaging, synchronous prompt RPC, and member listing.

## Requirements

### Requirement: p2p_send fire-and-forget messaging

`p2p_send` SHALL send attributed text to a named council member with a required `triggerTurn` boolean (no default). For Pi, `triggerTurn: true` SHALL start a turn once idle, batching messages queued while busy; when `false` it SHALL deliver as a steer without starting a turn. For external Claude, the host SHALL submit text to the member's pane instead. The result SHALL report transport acceptance or confirmed pane submission, without claiming recipient acknowledgment or processing.

#### Scenario: Send without triggering a turn
- **WHEN** `p2p_send` is called targeting a Pi member with `triggerTurn: false`
- **THEN** the recipient's user display and model-facing textual content identify the sender and show the message, and no agent turn is started solely for that message

#### Scenario: Send with triggerTurn to a busy recipient
- **WHEN** `p2p_send` is called with `triggerTurn: true` while the recipient's Pi agent is mid-turn
- **THEN** the message is queued and delivered as a new turn after the recipient becomes idle, batched with any other queued messages, with every batched item textually attributed to its sender

#### Scenario: Sender sees a steer call
- **WHEN** `p2p_send` is called with `triggerTurn: false` in TUI mode
- **THEN** the call display identifies the target, labels the delivery as a steer, shows a bounded message preview when collapsed, and shows the full message when expanded

#### Scenario: Sender sees a triggering call
- **WHEN** `p2p_send` is called with `triggerTurn: true` in TUI mode
- **THEN** the call display identifies the target, labels the delivery as triggering once idle, shows a bounded message preview when collapsed, and shows the full message when expanded

#### Scenario: Send accepted by transport
- **WHEN** the outbound p2p transport accepts a message, or the host directly confirms successful injection into an external Claude pane
- **THEN** the model-facing result confirms the target and distinguishes transport acceptance from pane submission, and the user-facing result indicates success without claiming that the recipient read or processed the message

#### Scenario: Send to an external Claude pane
- **WHEN** `p2p_send` targets an external Claude member
- **THEN** the host delivers the attributed message by pane injection; when the tool observes the injection result directly, it reports successful submission to the pane or a delivery error, without claiming that Claude read or processed the message. A WebSocket transport acceptance alone does not confirm pane delivery.

#### Scenario: Unknown target
- **WHEN** `p2p_send` targets a name not present on the council
- **THEN** the tool returns an error identifying the unknown target and listing available members, and the TUI renders the failure distinctly from success

### Requirement: p2p_ask synchronous prompt RPC

The system SHALL provide a `p2p_ask` tool that accepts a non-empty ordered array of requests, each containing a target agent name and a prompt, sends each attributed prompt to its named idle council member concurrently, and waits for every request to produce either a reply or a per-target failure. Target names within one call MUST be unique. The tool SHALL reject a duplicate-target batch before dispatching any request. A busy, missing, disconnected, timed-out, or otherwise failing target SHALL NOT prevent other distinct targets from completing. Partial updates and the final result SHALL preserve input request order regardless of completion order.

The caller's model-facing final result SHALL attribute every retained reply and failure to its target without decorative TUI-only formatting. The caller's user-facing result SHALL distinguish pending, successful, and failed targets, show aggregate reply, failure, and pending counts as applicable, and expose each outbound prompt and retained outcome when expanded. Historical stored calls using the former single `{ to, prompt }` shape SHALL remain executable and renderable as one-request batches.

#### Scenario: Successful ask
- **WHEN** `p2p_ask` contains distinct requests for multiple idle members
- **THEN** all prompts are dispatched without waiting for an earlier request to finish, each remote agent runs a turn on content that identifies the requester, the remote user display presents it as a remote prompt, and the final model-facing result attributes each reply in request order

#### Scenario: Different prompt per target
- **WHEN** a batch assigns different prompts to different target agents
- **THEN** each target receives only its own complete prompt

#### Scenario: Duplicate target rejection is atomic
- **WHEN** two or more requests in one `p2p_ask` batch name the same case-sensitive target
- **THEN** the tool returns a non-throwing validation error naming the duplicate target and dispatches none of the batch's prompts

#### Scenario: Completion order differs from request order
- **WHEN** later requests finish before earlier requests
- **THEN** progress and final result entries remain arranged in the original request order while each entry reflects its latest state

#### Scenario: Partial failure
- **WHEN** one target is missing or disconnects while another target replies successfully
- **THEN** the failed target receives an attributed normalized error, the successful target's reply is retained, and the aggregate result reports both outcomes without failing the whole batch

#### Scenario: Ask times out
- **WHEN** one remote agent produces no response within the inactivity window while other batch requests remain active or have settled
- **THEN** that target receives an error naming it and the elapsed time, sibling requests continue independently, and the caller's session continues normally

#### Scenario: Ask target is busy
- **WHEN** one request targets a member that is already running or handling another remote prompt
- **THEN** no prompt is injected for that target, its row settles as a visibly distinct busy failure, and requests to other targets continue independently

#### Scenario: Batch cancellation
- **WHEN** the caller aborts an in-flight batch
- **THEN** every outstanding request observes the abort, settled outcomes remain attributable, and pending requests resolve as aborted without terminating the caller's session

#### Scenario: Live batch rendering
- **WHEN** a `p2p_ask` batch is executing in TUI mode
- **THEN** the result displays one tree row per target in request order, each pending row animates through `⠋ ⠙ ⠹ ⠸ ⠼ ⠴ ⠦ ⠧ ⠇ ⠏` at 80 millisecond intervals, settled rows change independently to `✓` or `✗`, and the aggregate line reports replies, failures, and pending requests that currently exist

#### Scenario: Ask call rendering
- **WHEN** a completed batch result is collapsed in TUI mode
- **THEN** it shows a `p2p_ask` heading, a compact target tree using `✓` for success and `✗` for failure, and an aggregate reply and failure count without showing prompts or reply bodies

#### Scenario: Expanded completed batch rendering
- **WHEN** a completed batch result is expanded in TUI mode
- **THEN** the target tree shows the full soft-wrapped outbound prompt beneath each target, followed by the aggregate count and an attributed outcome section that shows each retained reply or normalized error beneath its `✓` or `✗` target
- **AND** the first outcome immediately follows the aggregate line without an intervening blank line, each outcome symbol aligns horizontally with the aggregate symbol, and its reply or error is indented two spaces beneath the outcome symbol

#### Scenario: Historical single ask
- **WHEN** a stored tool call using `{ to, prompt }` is resumed or rendered
- **THEN** it is treated compatibly as a one-request batch without exposing the legacy shape in the current public schema

### Requirement: p2p_ls member listing

`p2p_ls` SHALL list the connected council's name, caller role, allowed harnesses, allowed Pi/Claude variants (always including `default`), and per-member `name`, `isSelf`, `role`, `harness`, `cwd`, `status`, and `can_kick`. Output SHALL omit model, context usage, context bars, and connection type. Its TUI renderer SHALL show a compact `spawn`-style tree when collapsed and full structured output when expanded.

#### Scenario: Listing members
- **WHEN** `p2p_ls` is called while connected to a council with `claude` enabled, configured Pi/Claude variants, and members `agent1` (self), `agent2` (added by `agent1`), and `claude-rev` (added by `agent2`)
- **THEN** the result includes `Your Role`, `allowed harnesses: pi, claude`, `allowed_pi_variants`, `allowed_claude_variants`, and each member's `name`, `role`, `harness`, `cwd`, and `can_kick` (`true` for `agent2` and `claude-rev`, `false` for `agent1`)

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
- **THEN** each member exposes `name`, `isSelf`, `harness`, `canKick`, and available `status`, `role`, and `cwd` fields, and omits `model`, `context`, and `connectionType`

#### Scenario: Listing omits diagnostics
- **WHEN** roster identities contain model and context data and network connection classifications
- **THEN** the `p2p_ls` human-readable output contains none of those diagnostics or context progress bars

#### Scenario: Collapsed and expanded tree rendering
- **WHEN** a `p2p_ls` result is rendered in TUI mode
- **THEN** collapsed mode displays a concise header with member count, harnesses/variants summary, and tree rows for each member, and expanded mode additionally displays the full structured text output

### Requirement: p2p inbound message presentation

The system SHALL represent inbound peer sends, remote prompts, and council membership notices (member join and kick) with structured metadata for user rendering while keeping provenance in model-facing text. The TUI SHALL render join and kick notices with the same quote-gutter style used for `p2p_send` and `p2p_ask` messages without adding decorative formatting to model-facing text.

#### Scenario: Single inbound steer presentation
- **WHEN** a non-triggering peer message arrives
- **THEN** the user sees the sender, steer delivery mode, and message content, while the model-facing text independently identifies the sender

#### Scenario: Triggering batch presentation
- **WHEN** one or more queued peer messages trigger a turn after the recipient becomes idle
- **THEN** the user sees the batch count and sender for each item, and the model-facing text identifies the sender of every item

#### Scenario: Remote prompt presentation
- **WHEN** an idle member accepts a `p2p_ask` request
- **THEN** the recipient user sees a remote-prompt presentation naming the requester, and the recipient model receives equivalent requester attribution with the complete prompt

#### Scenario: Member join and kick notice presentation
- **WHEN** a member join or member kick notice arrives as a `triggerTurn: false` steer
- **THEN** the TUI renders it in a quote-gutter block styled consistently with peer messages, and the model-facing text identifies the joined/kicked member, role/cwd or kicker

### Requirement: p2p output bounds

The system SHALL keep collapsed `p2p_send` call previews and collapsed `p2p_ask` batch displays bounded and SHALL bound the combined model-facing output of a `p2p_ask` batch to Pi's standard tool-output line and byte limits. Reply text retained for user-facing expanded rendering SHALL use the same bounded representation rather than preserving hidden unbounded copies. Truncation SHALL remain explicit and SHALL allocate bounded space across batch outcomes so one oversized reply does not consume the entire reply budget without representing other outcomes.

#### Scenario: Long call argument in collapsed view
- **WHEN** a `p2p_send` message or a prompt within a `p2p_ask` batch exceeds the collapsed preview limit
- **THEN** the collapsed `p2p_send` call shows a visibly truncated preview, the collapsed `p2p_ask` result omits prompt and reply bodies entirely, and expanded mode provides the complete outbound argument

#### Scenario: Expanded batch prompt wrapping
- **WHEN** an expanded batch contains a prompt wider than the available terminal width
- **THEN** the complete prompt is soft-wrapped within the available width without exceeding it

#### Scenario: Oversized remote reply
- **WHEN** one or more remote replies cause the batch's combined output to exceed Pi's standard line or byte limit
- **THEN** the caller receives an attributed bounded representation of the batch with explicit truncation notices, other outcomes remain represented within the available budget, and no unbounded full reply is retained only in result details

### Requirement: Tool activation gated on council connection

`p2p_send`, `p2p_ask`, and `p2p_ls` SHALL be active only while the extension is enabled and connected to a council. `p2p_council` SHALL additionally require `rex` (`$REX_BLOCK`) or `tmux` (`$TMUX`). Inactive tools SHALL be absent from the model's tool list and system prompt while remaining registered so restored history still renders them.

#### Scenario: Fresh session with no council connection
- **WHEN** a session starts with `p2p_council.enabled: true` and the process holds no council connection
- **THEN** `p2p_send`, `p2p_ask`, `p2p_ls`, and `p2p_council` are not offered to the model and no p2p tool text appears in the system prompt

#### Scenario: Connected without tmux or rex
- **WHEN** a session is connected to a council outside both `tmux` and `rex`
- **THEN** `p2p_send`, `p2p_ask`, and `p2p_ls` are active, while `p2p_council` remains inactive and absent from the model's tool list

#### Scenario: Connected inside tmux or rex
- **WHEN** a session is connected to a council inside `tmux` or `rex`
- **THEN** `p2p_send`, `p2p_ask`, `p2p_ls`, and `p2p_council` are all active

#### Scenario: Restored history renders while tools are inactive
- **WHEN** a session restores history containing prior p2p tool calls and no council connection exists
- **THEN** those tool calls render with their own renderers rather than Pi's fallback rendering, while the tools stay inactive

#### Scenario: Disabled feature
- **WHEN** a session starts with `p2p_council.enabled: false`
- **THEN** all p2p tools are inactive regardless of any connection state

### Requirement: Tool activation follows user connection actions

Joining or creating a council (including via CLI auto-join flags) SHALL activate the eligible p2p tools (`p2p_send`, `p2p_ask`, `p2p_ls`, and `p2p_council` when in `rex`/`tmux`), and manually disconnecting from a council SHALL deactivate them. Automatic connection churn such as host-loss promotion SHALL NOT deactivate them.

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

While the extension is active, all four tools SHALL remain registered. An invocation without a connection SHALL return a non-throwing error directing the caller to `/p2p-council`, including during reconnection or promotion. Outside `rex` and `tmux`, `p2p_council` SHALL stay inactive; a restored-history invocation while connected SHALL return a non-throwing error explaining the multiplexer requirement.

#### Scenario: Tool called while disconnected
- **WHEN** `p2p_ls` or `p2p_council` is invoked and the session is not connected to any council
- **THEN** the tool returns an error result indicating no council connection and referencing `/p2p-council`

#### Scenario: Restored management call outside a supported multiplexer
- **WHEN** a connected session invokes `p2p_council` from restored history outside both `rex` and `tmux`
- **THEN** the tool returns an error explaining the multiplexer requirement without throwing or becoming active

#### Scenario: Connection ends while a call is in flight
- **WHEN** the user disconnects while a p2p tool call issued earlier in the same turn is still executing
- **THEN** the call resolves with the no-connection error result instead of failing the turn

### Requirement: p2p_council tool schema and rendering

The system SHALL provide a `p2p_council` tool accepting `action: "add" | "kick"` and a non-empty `members` array, with a concise `spawn`-style TUI renderer showing each target member's outcome (`✓` / `✗`) when collapsed and full details when expanded.

#### Scenario: Rendering add and kick results
- **WHEN** `p2p_council(action: "add", ...)` or `p2p_council(action: "kick", ...)` completes in TUI mode
- **THEN** the collapsed result shows a compact `p2p_council` heading with action and per-member tree rows (`✓` or `✗`), and expanded mode shows full per-member details or error reasons

### Requirement: p2p_ask rejects external harnesses

When a `p2p_ask` batch targets a member whose harness is an external harness (such as `"claude"`), that request entry SHALL fail with a clear error explaining that synchronous `p2p_ask` is unsupported for external harnesses and directing the caller to use `p2p_send`, without preventing sibling Pi requests in the same batch from completing.

#### Scenario: Mixed batch with Pi and Claude targets
- **WHEN** `p2p_ask` targets both a Pi member `worker` and a Claude member `claude-rev`
- **THEN** `claude-rev` settles with a clear error recommending `p2p_send`, while `worker` runs and returns its reply normally

### Requirement: Concise p2p tool prompt guidelines

Every p2p tool (`p2p_ls`, `p2p_send`, `p2p_ask`, `p2p_council`) SHALL define a concise single-line `promptSnippet` and short, action-oriented `promptGuidelines` (modeled on `multiverse` `spawn` tool guidelines) that state when to use each tool, key constraints (e.g., unique batch targets for `p2p_ask`, `p2p_send`-only for external harnesses, `p2p_ls` for checking members/variants/kick permissions), and avoid redundant prose.

#### Scenario: Guidelines stay concise and non-overlapping
- **WHEN** a connected Pi session builds its system prompt with active p2p tools
- **THEN** each active p2p tool contributes a concise `promptSnippet` and brief bulleted `promptGuidelines` consistent with `multiverse` tool conventions
