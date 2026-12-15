# Spec Delta

## MODIFIED Requirements

### Requirement: Membership and status propagation

The roster SHALL identify exactly one host and classify all other members as clients, independently of local identity. WebSocket clients SHALL complete a welcome handshake with their final name and the complete roster before reporting join success, and SHALL receive subsequent membership and status updates. External harness members (`claude`, `gemini` and `codex`) SHALL appear in that roster without a WebSocket handshake, query it via MCP, and not participate in host election.

#### Scenario: Status fields are sufficient to render usage
- **WHEN** a Pi member publishes a status update
- **THEN** it carries activity state (idle, thinking, or the active tool), canonical model ID, and context usage (tokens and context window) without requiring additional queries

#### Scenario: Join visibility
- **WHEN** a new WebSocket client joins a council with an existing host, WebSocket clients, and external Claude, Gemini or Codex members
- **THEN** existing WebSocket members are notified of the new client's full identity, and the join completes only after the joiner knows the actual host, all existing members and their roster statuses, and its final assigned name

#### Scenario: External member becomes visible without a WebSocket handshake
- **WHEN** the host spawns and registers a Claude, Gemini or Codex member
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

### Requirement: Host-death promotion

When the council host terminates without a clean council shutdown, remaining clients SHALL race, after a jittered delay, to bind the council's recorded port. Exactly one client SHALL win (port binding is the arbiter), become the new host, and atomically update the registry entry with its own process id while preserving the council name and port. Losing clients SHALL reconnect to the new host as clients. The council SHALL remain addressable under the same name and port across promotion.

#### Scenario: Promotion after host crash
- **WHEN** a council host process dies while two clients are connected
- **THEN** one client becomes the new host on the same port, the other reconnects as its client, and the registry entry reflects the new host

#### Scenario: Manual disconnect does not trigger promotion for the leaver
- **WHEN** a client disconnects from a council intentionally
- **THEN** it does not attempt to rejoin or promote, and remaining members continue undisturbed

#### Scenario: Promotion with a live Codex pane
- **WHEN** a Pi client takes over a council with a live Codex member and valid registry credentials
- **THEN** it recovers the member identity, variant, lineage, pane and registry credentials so the same pane can resume MCP communication and receive messages without relaunch or election participation

#### Scenario: Missing or unreadable Codex credentials on promotion
- **WHEN** a promoted host cannot recover a token from the Codex member's registry config
- **THEN** it skips restoration, closes the pane and cleans member files without substituting the council session token
