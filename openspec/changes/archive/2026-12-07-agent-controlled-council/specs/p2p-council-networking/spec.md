# Spec Delta

## MODIFIED Requirements

### Requirement: Agent identity resolution

An agent's identity SHALL consist of a name, an optional role, its harness (`"pi"` or `"claude"`), optional variant name, optional ancestor `lineage` list, optional multiplexer pane metadata, its canonical model ID, its cwd, its status, and its context usage. For Pi members, the canonical model ID SHALL be sourced from the active model's `id` value rather than its human-readable display name. Default name and default role SHALL be read from `<cwd>/.arsenal/p2p-role.yml` (keys `name`, `role` with `description` as legacy alias) where cwd is the directory pi was launched from, with no upward directory traversal. When the file is absent or omits `name`, the name SHALL default to the basename of the cwd. A connection request MAY supply a user-chosen or flag-chosen registration name and/or role that overrides the defaults for that connection; overrides SHALL apply only at runtime and SHALL NOT be persisted to `<cwd>/.arsenal/p2p-role.yml`. The council SHALL deduplicate colliding names by appending a numeric suffix, applying the same deduplication to default and overridden names. Registration paths that are not user-initiated — reconnection after a dropped link and promotion to host — SHALL re-register under the session's current name and role without prompting.

#### Scenario: Default name from cwd
- **WHEN** an agent launched in `/some/path/plugin_repository` with no `.arsenal/p2p-role.yml` connects to a council
- **THEN** it is registered under the name `plugin_repository` with harness `pi`

#### Scenario: Custom identity from p2p-role.yml
- **WHEN** `<cwd>/.arsenal/p2p-role.yml` contains `name: reviewer` and `description: reviews PRs` (or `role: reviews PRs`)
- **THEN** the agent's default name is `reviewer` and its default role is `reviews PRs`

#### Scenario: Per-connection name override
- **WHEN** an agent whose default name is `reviewer` and default role is `reviews PRs` connects supplying name `reviewer-api` and role `API security audit`
- **THEN** it is registered as `reviewer-api` with role `API security audit`, and `<cwd>/.arsenal/p2p-role.yml` is not modified

#### Scenario: Empty role override clears default role for that connection
- **WHEN** an agent whose default role is `reviews PRs` connects supplying an empty role `""`
- **THEN** it is registered with no role defined for that connection and `<cwd>/.arsenal/p2p-role.yml` is unchanged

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
- **WHEN** an agent connected as `reviewer-api` with role `API audit` loses its link and reconnects, or is promoted to host
- **THEN** it re-registers under `reviewer-api` with role `API audit` without prompting the user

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

## ADDED Requirements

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
