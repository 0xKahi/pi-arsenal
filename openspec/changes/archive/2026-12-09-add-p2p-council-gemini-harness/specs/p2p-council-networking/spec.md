# Spec Delta

## MODIFIED Requirements

### Requirement: Membership and status propagation

The roster SHALL identify exactly one host and classify all other members as clients, independently of local identity. WebSocket clients SHALL complete a welcome handshake with their final name and the complete roster before reporting join success, and SHALL receive subsequent membership and status updates. External harness members (`claude` and `gemini`) SHALL appear in that roster without a WebSocket handshake, query it via MCP, and not participate in host election.

#### Scenario: Status fields are sufficient to render usage
- **WHEN** a Pi member publishes a status update
- **THEN** it carries activity state (idle, thinking, or the active tool), canonical model ID, and context usage (tokens and context window) without requiring additional queries

#### Scenario: Join visibility
- **WHEN** a new WebSocket client joins a council with an existing host, WebSocket clients, and external Claude or Gemini members
- **THEN** existing WebSocket members are notified of the new client's full identity, and the join completes only after the joiner knows the actual host, all existing members and their roster statuses, and its final assigned name

#### Scenario: External member becomes visible without a WebSocket handshake
- **WHEN** the host spawns and registers a Claude or Gemini member
- **THEN** existing WebSocket members receive its identity and roster status, and the external member can query the roster through its authenticated MCP endpoint

#### Scenario: Joining session retains client role
- **WHEN** an agent connects as a client and receives its welcome handshake
- **THEN** its local roster classifies the remote council owner with connection type `host` and itself and all other non-host members with connection type `client` while separately identifying itself as the local member

#### Scenario: Welcome handshake does not arrive
- **WHEN** a transport connection opens but no valid welcome handshake arrives within the join timeout
- **THEN** the join fails, the partial connection is closed, and the session does not report itself as connected

#### Scenario: Status change propagates
- **WHEN** a Pi member's agent starts running a tool
- **THEN** other WebSocket members' view of that agent's status reflects `tool:<name>` until the state changes and associates the update with that member's canonical model ID

### Requirement: Host-routed council management RPC

The council protocol SHALL support id-correlated `manage_request` and `manage_response` messages over WebSocket so any connected Pi member can delegate `add` and `kick` operations to the host. The host SHALL authenticate the requester from its registered socket identity rather than trusting a client-supplied sender field.

#### Scenario: Client agent delegates add to host
- **WHEN** a client Pi member `agent2` sends a `manage_request` to add `agent3`
- **THEN** the host records `agent2` as the immediate parent in `agent3`'s lineage, spawns the pane, and returns the per-member result in `manage_response`

#### Scenario: Host failover preserves member metadata
- **WHEN** the host terminates and a client Pi promotes to host on the same port and token
- **THEN** the promoted host restores external Claude and Gemini members from synced metadata (`harness`, `variant`, `lineage`, `paneId`, `mux`) and continues serving their `/mcp` endpoint using credentials recovered from their MCP configs. It also restores Pi-spawned pane tracking (`paneId`, `mux`) in `spawnedPanes` so those panes remain available for layout and kick operations
