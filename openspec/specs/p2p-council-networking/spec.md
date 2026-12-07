## Purpose

Defines the hub-and-spoke networking layer for pi-to-pi communication: named council lifecycle, discovery via a per-user registry, agent identity, membership, host-death promotion, and the peek roster query.

## Requirements

### Requirement: Named councils as independent localhost servers

The system SHALL support multiple concurrently running councils, each identified by a unique name and served on its own `127.0.0.1` port. Agents connected to one council SHALL NOT be visible to or reachable from agents on another council.

#### Scenario: Two councils are isolated
- **WHEN** agent A is connected to council "frontend" and agent B is connected to council "infra"
- **THEN** neither agent appears in the other's member list and messages cannot be exchanged between them

#### Scenario: Creating a council
- **WHEN** an agent creates a council with a name not present in the registry
- **THEN** a server is started on an available localhost port, the creating agent becomes the council host, and a registry entry is written for the council

#### Scenario: Creating a council whose name already exists
- **WHEN** an agent attempts to create a council with a name that has a live registry entry
- **THEN** the creation is rejected with an error identifying the existing council

### Requirement: Council registry with staleness detection

The system SHALL maintain a per-user registry of councils, one file per council at `~/.arsenal/p2p-councils/<name>.json`, recording at least the council name, port, host process id, and creation time. Registry writes SHALL be atomic. Before presenting or connecting to a registered council, the system SHALL validate the entry (host process liveness and/or connect probe) and SHALL prune entries that fail validation.

#### Scenario: Stale entry pruned
- **WHEN** a registry entry's host process is dead and no server answers on the recorded port
- **THEN** the entry is removed and the council is not listed as available

#### Scenario: Clean shutdown removes the entry
- **WHEN** a council host disconnects intentionally and no clients remain to promote
- **THEN** the council's registry entry is removed

#### Scenario: Legacy registry is not discovered
- **WHEN** `~/.arsenal/p2p-hubs/` contains entries and `~/.arsenal/p2p-councils/` contains none
- **THEN** the legacy entries are neither listed nor migrated as available councils

### Requirement: Agent identity resolution

An agent's identity SHALL consist of a name, an optional description, its canonical Pi model ID, its cwd, its status, and its context usage. The canonical model ID SHALL be sourced from the active model's `id` value rather than its human-readable display name. Name and description SHALL be read from `<cwd>/.arsenal/p2p-role.yml` (keys `name`, `description`) where cwd is the directory pi was launched from, with no upward directory traversal. When the file is absent or omits `name`, the name SHALL default to the basename of the cwd. This resolved name is the session's default name. A connection request MAY supply a user-chosen registration name that overrides the default name for that connection; when no override is supplied, the default name SHALL be used. An override SHALL affect only the name and SHALL NOT be persisted to `<cwd>/.arsenal/p2p-role.yml`, so the resolved default name is unchanged for later connections. The description SHALL always come from `<cwd>/.arsenal/p2p-role.yml` and SHALL NOT be overridable per connection. The council SHALL deduplicate colliding names by appending a numeric suffix, applying the same deduplication to a default name and to an overridden name. Registration paths that are not user-initiated — reconnection after a dropped link and promotion to host — SHALL re-register under the session's current name without prompting for a new one.

#### Scenario: Default name from cwd
- **WHEN** an agent launched in `/some/path/plugin_repository` with no `.arsenal/p2p-role.yml` connects to a council
- **THEN** it is registered under the name `plugin_repository`

#### Scenario: Custom identity from p2p-role.yml
- **WHEN** `<cwd>/.arsenal/p2p-role.yml` contains `name: reviewer` and `description: reviews PRs`
- **THEN** the agent registers as `reviewer` and its description is visible to other members

#### Scenario: Per-connection name override
- **WHEN** an agent whose default name is `reviewer` connects supplying the registration name `reviewer-api`
- **THEN** it is registered as `reviewer-api`, its description still comes from `<cwd>/.arsenal/p2p-role.yml`, and the file is not modified

#### Scenario: Override does not change the default name
- **WHEN** an agent whose default name is `reviewer` connects as `reviewer-api`, disconnects, and resolves its identity again
- **THEN** its default name is still `reviewer`

#### Scenario: Canonical model identity
- **WHEN** the active model has ID `gpt-5.6-sol` and display name `GPT-5.6 Sol`
- **THEN** the agent identity advertises `gpt-5.6-sol` as its model

#### Scenario: Name collision
- **WHEN** a second agent registers with a name already taken on the council
- **THEN** the council assigns it a deduplicated name (e.g. `reviewer-2`) and informs the joining agent

#### Scenario: Overridden name collision
- **WHEN** an agent registers with the overridden name `reviewer-api` on a council that already has a member named `reviewer-api`
- **THEN** the council assigns it a deduplicated name such as `reviewer-api-2` and informs the joining agent

#### Scenario: Reconnection keeps the current name
- **WHEN** an agent connected as `reviewer-api` loses its link and reconnects, or is promoted to host
- **THEN** it re-registers under its current name without prompting the user for a name

### Requirement: Membership and status propagation

The roster SHALL identify exactly one host and classify all other members as clients, independently of local identity. WebSocket clients SHALL complete a welcome handshake with their final name and the complete roster before reporting join success, and SHALL receive subsequent membership and status updates. External Claude members SHALL appear in that roster without a WebSocket handshake, query it via MCP, and not participate in host election.

#### Scenario: Status fields are sufficient to render usage
- **WHEN** a Pi member publishes a status update
- **THEN** it carries activity state (idle, thinking, or the active tool), canonical model ID, and context usage (tokens and context window) without requiring additional queries

#### Scenario: Join visibility
- **WHEN** a new WebSocket client joins a council with an existing host, WebSocket clients, and external Claude members
- **THEN** existing WebSocket members are notified of the new client's full identity, and the join completes only after the joiner knows the actual host, all existing members and their roster statuses, and its final assigned name

#### Scenario: External member becomes visible without a WebSocket handshake
- **WHEN** the host spawns and registers a Claude member
- **THEN** existing WebSocket members receive its identity and roster status, and the Claude member can query the roster through its authenticated MCP endpoint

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

### Requirement: Peek roster query

The system SHALL support a peek operation: a short-lived connection to a council that requests the current roster (host and clients with full identity: name, model, context usage, status, description, cwd) without registering as a member. Peekers SHALL NOT appear in any member list, status update, or member-visible notification.

#### Scenario: Peek returns roster without joining
- **WHEN** an agent peeks a council it is not connected to
- **THEN** it receives the council's current roster and the council's members observe no join or leave event

### Requirement: Process-scoped connection across runtime replacement

A connected council membership SHALL belong to the running Pi process rather than to one replaceable extension runtime. When Pi replaces the extension runtime for reload, new, resume, or fork while retaining the process, the system SHALL preserve the same transport connection, council name, host/client connection type, assigned member name, roster, and queued inbound chat messages. The replacement runtime SHALL bind to that connection without producing a member leave/join cycle or creating a second local member. Final Pi process shutdown SHALL close the preserved connection using the existing clean shutdown behavior.

#### Scenario: Hosted council survives reload
- **WHEN** a Pi process hosting a council replaces its extension runtime for `/reload`
- **THEN** its server remains reachable on the same port, its registry entry continues to identify the same process, connected clients observe neither a host loss nor a membership cycle, and the replacement runtime reports the same host connection type

#### Scenario: Client connection survives session replacement
- **WHEN** a connected client starts, resumes, or forks a session without exiting Pi
- **THEN** the replacement runtime reports the client connected under the same assigned name and client connection type, and the council observes no leave or duplicate join

#### Scenario: Final process shutdown
- **WHEN** Pi exits while its process-scoped p2p service is connected
- **THEN** the connection is closed, a hosting process performs clean registry cleanup, and connected clients follow the existing host-loss behavior

### Requirement: Runtime rebinding and detached-runtime handling

The process-scoped connection SHALL allow at most one current extension runtime binding. Rebinding SHALL replace stale API, session context, event, and UI references with those from the current runtime and SHALL publish current idle, model, and context information. While no runtime is attached, inbound chat messages SHALL remain queued for delivery after attachment, remote prompt requests SHALL receive a prompt-response error indicating temporary runtime unavailability, and pending runtime-owned prompt operations SHALL terminate rather than survive into an unrelated runtime. If no replacement runtime attaches within a bounded handoff interval, the process-scoped connection SHALL shut down cleanly.

#### Scenario: Replacement runtime binds
- **WHEN** a replacement enabled runtime starts while the process-scoped service is connected
- **THEN** it becomes the sole active binding, receives queued chat messages according to their requested turn behavior, and publishes status using the replacement session's current model and context

#### Scenario: Chat arrives during runtime handoff
- **WHEN** a council member sends chat while the connected process has no attached extension runtime during replacement
- **THEN** the message remains queued and is delivered once the replacement runtime binds, without creating a duplicate council member

#### Scenario: Prompt arrives during runtime handoff
- **WHEN** a member sends a synchronous remote prompt while the target process has no attached extension runtime
- **THEN** the target remains connected and promptly returns an error indicating that its runtime is temporarily unavailable

#### Scenario: Replacement runtime never attaches
- **WHEN** an extension runtime shuts down for replacement but no enabled replacement binds within the handoff interval
- **THEN** the process-scoped connection closes cleanly and does not remain as a ghost host or client

### Requirement: Council join and kick membership notices

When any member joins a council (whether added by an agent or joined manually by a user), the council SHALL deliver a `triggerTurn: false` steer notice to all other connected members excluding the newly joined member, identifying who added it (when agent-added), its name, role, and cwd. When a member is kicked, the council SHALL deliver a `triggerTurn: false` steer notice to all remaining members excluding the kicking agent, identifying the removed member and who kicked it.

#### Scenario: Agent-added member triggers join notice to other members
- **WHEN** `agent1` adds `agent2` (role `frontend`, cwd `/app`) to a council that also contains `agent0`
- **THEN** `agent0` and `agent1` receive a `triggerTurn: false` join notice containing `agent2`, its role, and its cwd, and `agent2` does not receive that notice

#### Scenario: Manual join triggers join notice to existing members
- **WHEN** a user manually joins a council as `helper` while `host` is connected
- **THEN** `host` receives a `triggerTurn: false` join notice for `helper` without duplicate notifications, and `helper` does not receive it

#### Scenario: Kick triggers leave notice to remaining non-kicker members
- **WHEN** `agent1` kicks `agent2` in a council that also contains `agent0`
- **THEN** `agent0` receives a `triggerTurn: false` kick notice stating `agent2` left and was kicked by `agent1`, while `agent1` does not receive it

### Requirement: Host-routed council management RPC

The council protocol SHALL support id-correlated `manage_request` and `manage_response` messages over WebSocket so any connected Pi member can delegate `add` and `kick` operations to the host. The host SHALL authenticate the requester from its registered socket identity rather than trusting a client-supplied sender field.

#### Scenario: Client agent delegates add to host
- **WHEN** a client Pi member `agent2` sends a `manage_request` to add `agent3`
- **THEN** the host records `agent2` as the immediate parent in `agent3`'s lineage, spawns the pane, and returns the per-member result in `manage_response`

#### Scenario: Host failover preserves member metadata
- **WHEN** the host terminates and a client Pi promotes to host on the same port and token
- **THEN** the promoted host restores external Claude members from synced metadata (`harness`, `variant`, `lineage`, `paneId`, `mux`) and continues serving their `/mcp` endpoint using credentials recovered from their MCP configs. It also restores Pi-spawned pane tracking (`paneId`, `mux`) in `spawnedPanes` so those panes remain available for layout and kick operations
