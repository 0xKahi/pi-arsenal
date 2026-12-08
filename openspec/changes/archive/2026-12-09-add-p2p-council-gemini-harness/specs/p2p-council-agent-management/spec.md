# Spec Delta

## ADDED Requirements

### Requirement: External Gemini harness via Antigravity CLI and host MCP

The council host SHALL support `harness: "gemini"` backed by Antigravity CLI (`agy`) over the host's authenticated Streamable HTTP MCP endpoint (`POST /mcp`) via a single managed `p2p-council` stdio MCP bridge registered in `~/.gemini/config/mcp_config.json`. For each spawned Gemini member, the host SHALL store a private `0600` per-member MCP config file in the council registry, ensure the `p2p-council` stdio bridge entry is registered in `~/.gemini/config/mcp_config.json` without writing Bearer tokens there, and launch `agy` with `P2P_COUNCIL_MCP_CONFIG=<configPath>` in its environment, a `0600` `--settings` file allowing `mcp(p2p-council/*)`, optional `--model` and `--effort`, and `--prompt-interactive` with role and `p2p-council` MCP instructions.

#### Scenario: Launching Gemini via Antigravity CLI with council configuration
- **WHEN** the host spawns a `gemini` member named `gem-rev` in council `aa` with a configured variant specifying `model` and `effort`
- **THEN** the host ensures the single `p2p-council` stdio bridge entry is registered in `~/.gemini/config/mcp_config.json` without disturbing unrelated entries, writes a `0600` per-member registry MCP config file and a `0600` session settings file allowing `mcp(p2p-council/*)`, and launches `agy` with `P2P_COUNCIL_MCP_CONFIG=<configPath>`, `--model`, `--effort`, `--settings <path>`, and `--prompt-interactive` referencing the `p2p-council` MCP server's `p2p_ls` and `p2p_chat` tools

#### Scenario: Multiple Gemini members isolate MCP credentials
- **WHEN** two `gemini` members are spawned in the same council or workspace
- **THEN** both share the single `p2p-council` stdio bridge entry in `~/.gemini/config/mcp_config.json`, each pane receives its own `P2P_COUNCIL_MCP_CONFIG` pointing to its own `0600` file with a unique Bearer token and `?member=` URL, and neither pane sees the other member's MCP server or credentials

#### Scenario: Non-council Antigravity session sees no council tools
- **WHEN** `agy` spawns the `p2p-council` stdio bridge outside a council pane (with `P2P_COUNCIL_MCP_CONFIG` unset or missing)
- **THEN** the bridge completes MCP `initialize` cleanly without error and returns an empty tool list (`tools: []`)

#### Scenario: Gemini member registers and becomes ready
- **WHEN** the host spawns the `agy` pane and receives authenticated MCP startup activity within the readiness window
- **THEN** the member is registered without a WebSocket handshake, visible in the roster under its assigned name with `harness: "gemini"`, and the add completes successfully

#### Scenario: Gemini readiness window expires
- **WHEN** a spawned `gemini` member has not contacted MCP by the readiness deadline
- **THEN** the host keeps the member registered if its pane remains live, or removes it, deletes its registry MCP config and session settings files, and reports an add failure if the pane exited

### Requirement: Scoped Gemini workspace auto-trust via session settings

The host SHALL include the resolved target cwd in `trustedWorkspaces` inside the temporary `--settings` file passed to `agy` only when the resolved target cwd is equal to or inside the caller's workspace, without mutating `~/.gemini/antigravity-cli/settings.json`.

#### Scenario: Gemini target is inside the caller workspace
- **WHEN** a caller spawns a `gemini` member in its own workspace or a directory contained within it
- **THEN** the temporary `--settings` file includes that target cwd in `trustedWorkspaces` and `~/.gemini/antigravity-cli/settings.json` is not modified

#### Scenario: Gemini target is outside the caller workspace
- **WHEN** the resolved `gemini` target cwd is outside the caller's workspace
- **THEN** the temporary `--settings` file omits `trustedWorkspaces` for that target and leaves trust prompting to `agy`

## MODIFIED Requirements

### Requirement: Agent add member via p2p_council

Connected agents in a supported terminal multiplexer SHALL be able to add one or more members in a single `p2p_council(action: "add", members: [...])` call. Each member entry specifies `name`, optional `harness` (`"pi"`, `"claude"`, or `"gemini"`, defaulting to `"pi"`), optional `role`, optional `cwd` (defaulting to caller cwd), and optional `variant` (defaulting to `"default"`). Execution SHALL route through the council host and report per-member outcomes.

#### Scenario: Adding a Pi member with default harness and variant
- **WHEN** a connected Pi agent calls `p2p_council(action: "add", members: [{ name: "worker", role: "implement tests" }])`
- **THEN** the host spawns a Pi pane configured to auto-join the council as `worker` with role `"implement tests"`, waits until `worker` registers, and returns a success result for `worker`

#### Scenario: Pi join times out after pane spawn
- **WHEN** a spawned Pi process does not complete council registration within the bounded join timeout
- **THEN** the host reports a per-member timeout, clears the pending registration, and closes the spawned pane

#### Scenario: Adding a member with a configured variant
- **WHEN** an agent calls `p2p_council(action: "add", members: [{ name: "coder", harness: "pi", variant: "variant1" }])` and `variant1` is configured under `variants.pi`
- **THEN** the spawned Pi process is launched with the variant's configured provider, model ID, and reasoning level

#### Scenario: Adding a Gemini member with a configured variant
- **WHEN** an agent calls `p2p_council(action: "add", members: [{ name: "gem", harness: "gemini", variant: "fast" }])` while `"gemini"` is in `externalHarnesses` and `fast` is configured under `variants.gemini`
- **THEN** the host spawns an `agy` pane configured with the `fast` variant's model and effort and registers `gem` with `harness: "gemini"`

#### Scenario: Rejecting disallowed harness or unknown variant
- **WHEN** an agent requests `harness: "claude"` or `harness: "gemini"` while that harness is not in `externalHarnesses`, or requests a variant name not defined for that harness
- **THEN** that member entry fails with a clear validation error listing allowed harnesses or variants without crashing the batch

#### Scenario: Partial batch failure
- **WHEN** a batch `add` contains one valid member and one member with an invalid variant
- **THEN** the valid member is spawned and registered while the invalid entry returns an error in the per-member batch result

### Requirement: Agent kick member and lineage hierarchy

Connected agents in a supported terminal multiplexer SHALL be able to kick one or more members via `p2p_council(action: "kick", members: [{ name }])`. Each spawned member SHALL record its full `lineage` of ancestor agent names. An agent SHALL be permitted to kick a target if and only if the caller's name appears in the target's `lineage`. Kicking a member SHALL close its pane, clean up any temp MCP config and session settings files, remove it from the council, and report the kicked member's harness in the per-member result without broadcasting a kick steer notice.

#### Scenario: Transitive lineage kick succeeds
- **WHEN** `agent1` adds `agent2` and `agent2` adds `agent3`, and `agent1` kicks `agent3`
- **THEN** `agent3`'s pane is closed, `agent3` is removed from the council, the kick result includes `agent3`'s harness, and no kick steer notice is sent to remaining members

#### Scenario: Kicking a Gemini member cleans up its MCP config and session settings
- **WHEN** an authorized ancestor kicks a `gemini` member
- **THEN** its pane is closed, its temp session settings file and registry MCP config file are deleted, and the kick result reports `harness: "gemini"`

#### Scenario: Ancestor kick survives intermediate departure
- **WHEN** `agent1` adds `agent2`, `agent2` adds `agent3`, `agent2` leaves the council, and `agent1` kicks `agent3`
- **THEN** `agent1` is still permitted to kick `agent3` because `agent1` remains in `agent3`'s lineage

#### Scenario: Unauthorized kick is rejected
- **WHEN** `agent3` attempts to kick `agent1`, `agent2`, or a manually joined member
- **THEN** the kick is rejected with a permission error and no pane is closed

### Requirement: Outbound p2p_chat delivery and liveness for external members

The host SHALL inject attributed `p2p_chat` messages into an external member's pane with a reply reminder referencing that harness's council MCP `p2p_chat` tool (`mcp__p2p-council__p2p_chat` for Claude; the `p2p-council` MCP `p2p_chat` tool for Gemini). It SHALL verify liveness after delivery errors and periodically; a dead pane SHALL cause roster removal, MCP config and session settings cleanup, and departure propagation. The host SHALL track spill files as soon as written and delete them on member removal or host disconnect.

#### Scenario: Delivering p2p_chat to Claude pane
- **WHEN** a Pi agent calls `p2p_chat({ requests: [{ to: "claude-rev", message: "Review auth.ts", wait: false }] })`
- **THEN** the host injects the attributed message into `claude-rev`'s multiplexer pane with a reminder to reply via `mcp__p2p-council__p2p_chat`

#### Scenario: Delivering p2p_chat to Gemini pane
- **WHEN** a Pi agent calls `p2p_chat({ requests: [{ to: "gem-rev", message: "Review auth.ts", wait: false }] })`
- **THEN** the host injects the attributed message into `gem-rev`'s multiplexer pane with a reminder to reply via the `p2p-council` MCP `p2p_chat` tool

#### Scenario: Transient delivery failure leaves a live member registered
- **WHEN** pane injection fails but a liveness check confirms the external pane is still live
- **THEN** the host treats the send as a delivery failure without removing the member or deleting its MCP config

#### Scenario: Spill files are removed with the member or council
- **WHEN** the host removes an external member with tracked spill files, or disconnects from the council
- **THEN** it deletes the affected spill files, including files written before an injection failure

#### Scenario: Manually closed Claude pane is cleaned up
- **WHEN** a user manually closes a Claude member's pane and another agent sends it a message (or a liveness check detects the dead pane)
- **THEN** the host removes the Claude member from the roster, removes its temp MCP config file, and broadcasts that the member left

#### Scenario: Manually closed Gemini pane is cleaned up
- **WHEN** a user manually closes a Gemini member's pane and another agent sends it a message (or a liveness check detects the dead pane)
- **THEN** the host removes the Gemini member from the roster, deletes its registry MCP config and temp session settings files, and broadcasts that the member left
