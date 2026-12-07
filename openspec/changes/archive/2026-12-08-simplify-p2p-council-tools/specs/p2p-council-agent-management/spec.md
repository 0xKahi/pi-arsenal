# Spec Delta

## ADDED Requirements

### Requirement: External Claude harness via host Streamable HTTP MCP with p2p_chat

The council host SHALL expose stateless Streamable HTTP MCP (`POST /mcp`) on localhost, reject requests with an `Origin` header, authenticate callers by per-member Bearer token, return HTTP `403` for a mismatched `?member=`, store tokens in additive `0600` member MCP configs recovered on promotion, and expose `p2p_ls` and batched `p2p_chat({ requests: [{ to, message }] })` to Claude members.

#### Scenario: Launching Claude with council configuration
- **WHEN** the host launches a Claude member
- **THEN** it passes the additive `--mcp-config`, `--allowedTools "mcp__p2p-council__*"`, `--append-system-prompt` (referencing `mcp__p2p-council__p2p_ls` and `mcp__p2p-council__p2p_chat`), `--name`, and the configured variant's `--model` and `--effort` flags

#### Scenario: Claude member receives native p2p_ls and p2p_chat MCP tools
- **WHEN** a Claude member is added to a council
- **THEN** the host MCP endpoint exposes `p2p_ls` and batched `p2p_chat({ requests: [{ to, message }] })` (without `wait` and without exposing `p2p_council`), and Claude's existing user and project MCP servers remain enabled

#### Scenario: Claude member registers and becomes ready
- **WHEN** the host spawns the Claude pane and receives authenticated MCP startup activity within the readiness window
- **THEN** the member is registered without a WebSocket handshake, visible in the roster under its assigned name, and the add completes successfully

#### Scenario: Claude readiness window expires
- **WHEN** a spawned Claude member has not contacted MCP by the readiness deadline
- **THEN** the host keeps the member registered if its pane remains live, or removes it and reports an add failure if the pane exited

#### Scenario: Multiple councils isolate their MCP endpoints
- **WHEN** two councils each spawn a Claude member named `reviewer`
- **THEN** each Claude process receives its own unique temp `--mcp-config` file targeting its own council port with its own member token, and neither can see or message the other council

#### Scenario: Unauthorized MCP request rejected
- **WHEN** a request to `POST /mcp` omits a valid bearer token or includes an `Origin` header
- **THEN** the host rejects the request with an HTTP error status

#### Scenario: Valid token cannot impersonate another member
- **WHEN** a Claude member sends a request with its valid Bearer token but selects another member's name with `?member=`
- **THEN** the host returns HTTP `403` without acting as the selected member

### Requirement: Outbound p2p_chat delivery and liveness for external members

The host SHALL inject attributed `p2p_chat` messages into the Claude member's pane with a reply reminder referencing `mcp__p2p-council__p2p_chat`. It SHALL verify liveness after delivery errors and periodically; a dead pane SHALL cause roster removal, MCP config deletion, and departure propagation. The host SHALL track spill files as soon as written and delete them on member removal or host disconnect.

#### Scenario: Delivering p2p_chat to Claude pane
- **WHEN** a Pi agent calls `p2p_chat({ requests: [{ to: "claude-rev", message: "Review auth.ts", wait: false }] })`
- **THEN** the host injects the attributed message into `claude-rev`'s multiplexer pane with a reminder to reply via `mcp__p2p-council__p2p_chat`

#### Scenario: Transient delivery failure leaves a live member registered
- **WHEN** pane injection fails but a liveness check confirms the Claude pane is still live
- **THEN** the host treats the send as a delivery failure without removing the member or deleting its MCP config

#### Scenario: Spill files are removed with the member or council
- **WHEN** the host removes a Claude member with tracked spill files, or disconnects from the council
- **THEN** it deletes the affected spill files, including files written before an injection failure

#### Scenario: Manually closed Claude pane is cleaned up
- **WHEN** a user manually closes a Claude member's pane and another agent sends it a message (or a liveness check detects the dead pane)
- **THEN** the host removes the Claude member from the roster, removes its temp MCP config file, and broadcasts that the member left

## MODIFIED Requirements

### Requirement: Agent kick member and lineage hierarchy

Connected agents in a supported terminal multiplexer SHALL be able to kick one or more members via `p2p_council(action: "kick", members: [{ name }])`. Each spawned member SHALL record its full `lineage` of ancestor agent names. An agent SHALL be permitted to kick a target if and only if the caller's name appears in the target's `lineage`. Kicking a member SHALL close its pane, clean up any temp MCP config, remove it from the council, and report the kicked member's harness in the per-member result without broadcasting a kick steer notice.

#### Scenario: Transitive lineage kick succeeds
- **WHEN** `agent1` adds `agent2` and `agent2` adds `agent3`, and `agent1` kicks `agent3`
- **THEN** `agent3`'s pane is closed, `agent3` is removed from the council, the kick result includes `agent3`'s harness, and no kick steer notice is sent to remaining members

#### Scenario: Ancestor kick survives intermediate departure
- **WHEN** `agent1` adds `agent2`, `agent2` adds `agent3`, `agent2` leaves the council, and `agent1` kicks `agent3`
- **THEN** `agent1` is still permitted to kick `agent3` because `agent1` remains in `agent3`'s lineage

#### Scenario: Unauthorized kick is rejected
- **WHEN** `agent3` attempts to kick `agent1`, `agent2`, or a manually joined member
- **THEN** the kick is rejected with a permission error and no pane is closed

## REMOVED Requirements

### Requirement: External Claude harness via host Streamable HTTP MCP
**Reason**: Replaced by `External Claude harness via host Streamable HTTP MCP with p2p_chat` after switching the MCP messaging tool from `p2p_send` to batched `p2p_chat`.
**Migration**: Claude members use `mcp__p2p-council__p2p_chat({ requests: [{ to, message }] })` instead of `mcp__p2p-council__p2p_send`.

### Requirement: Outbound delivery and liveness for external members
**Reason**: Replaced by `Outbound p2p_chat delivery and liveness for external members` after replacing `p2p_send` with `p2p_chat`.
**Migration**: Use `p2p_chat({ requests: [{ to, message, wait: false }] })` for external Claude pane delivery and reply via `mcp__p2p-council__p2p_chat`.
