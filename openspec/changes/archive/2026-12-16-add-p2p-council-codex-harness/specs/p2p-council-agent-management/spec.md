# Spec Delta

## MODIFIED Requirements

### Requirement: Agent add member via p2p_council

Connected agents in a supported terminal multiplexer SHALL be able to add one or more members in a single `p2p_council(action: "add", members: [...])` call. Each member entry specifies `name`, optional `harness` (`"pi"`, `"claude"`, `"gemini"`, or `"codex"`, defaulting to `"pi"`), optional `role`, optional `cwd` (defaulting to caller cwd), and optional `variant` (defaulting to `"default"`). Execution SHALL route through the council host and report per-member outcomes.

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
- **WHEN** an agent requests `harness: "claude"`, `harness: "gemini"` or `harness: "codex"` while that harness is not in `externalHarnesses`, or requests a variant name not defined for that harness
- **THEN** that member entry fails with a clear validation error listing allowed harnesses or variants without crashing the batch

#### Scenario: Partial batch failure
- **WHEN** a batch `add` contains one valid member and one member with an invalid variant
- **THEN** the valid member is spawned and registered while the invalid entry returns an error in the per-member batch result

### Requirement: Outbound p2p_chat delivery and liveness for external members

The host SHALL inject attributed `p2p_chat` messages into an external member's pane with a reply reminder referencing that harness's council MCP `p2p_chat` tool (`mcp__p2p-council__p2p_chat` for Claude; the `p2p-council` MCP `p2p_chat` tool for Gemini and Codex). On `tmux`, the host SHALL serialize outbound deliveries per external member and pause before submitting `Enter` for Codex so paste bursts do not swallow submission. It SHALL verify liveness after delivery errors and periodically by checking that the pane still has a running process (rather than merely an existing dead pane); a dead pane SHALL cause roster removal, MCP config and session settings cleanup, and departure propagation. The host SHALL track spill files as soon as written and delete them on member removal or host disconnect.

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

#### Scenario: Delivering to Codex
- **WHEN** a sender submits an asynchronous message to Codex
- **THEN** the host submits the attributed message to its pane with a reminder to reply using the p2p-council MCP p2p_chat tool

### Requirement: External Pi documentation guidance
The council SHALL make exactly one copy of the installed Pi documentation section available to each external member, retaining its instructions and resolved paths. Claude SHALL receive the section in its appended system prompt; Gemini SHALL discover a global skill and load its exact stock docs body on demand for relevant requests. It SHALL NOT copy other Pi prompt sections, workspace instructions, or conversation content into that guidance.

#### Scenario: Codex startup guidance
- **WHEN** the council starts an interactive Codex member
- **THEN** its initial prompt contains the exact installed Pi docs guidance once alongside role and MCP instructions

#### Scenario: Claude system instructions
- **WHEN** Claude launches
- **THEN** the appended system prompt contains the exact Pi docs guidance once alongside the council role and MCP instructions

#### Scenario: Gemini on-demand documentation
- **WHEN** Gemini launches
- **THEN** the global `pi-docs` skill is installed before launch and its description is discoverable, with no `always_on` rule or duplicate guidance in the initial interactive message
- **WHEN** a relevant Pi request triggers skill loading
- **THEN** Gemini loads the exact installed Pi documentation section, including its resolved README, docs and examples paths

## ADDED Requirements

### Requirement: Interactive Codex launch
The host SHALL spawn interactive `codex --no-daemon` in the requested workspace with member identity, role, council tool instructions and Pi guidance. It SHALL inherit workspace trust, sandbox and approvals without selecting a profile, modifying persistent settings or overriding those policies.

#### Scenario: Default launch
- **WHEN** an enabled Codex member is added without a variant
- **THEN** the pane receives no model or reasoning override and any required trust or approval prompts remain under user control

#### Scenario: Named launch
- **WHEN** a named Codex variant supplies model or effort
- **THEN** only supplied fields override Codex defaults via --model and model_reasoning_effort respectively

### Requirement: Private Codex MCP access
Each Codex invocation SHALL use native Streamable HTTP to the host's loopback /mcp endpoint with its own member URL and bearer credential. The council server SHALL expose only p2p_ls and batched asynchronous p2p_chat. Credentials SHALL stay out of command arguments, prompts, logs and global settings.

#### Scenario: Unsafe or unavailable launch
- **WHEN** the registry config is missing, malformed, points outside the expected member endpoint, or Codex cannot start
- **THEN** the add fails without disclosing credentials or leaving stale member files or registration

#### Scenario: Concurrent members
- **WHEN** two Codex members join from one workspace with an existing shared daemon
- **THEN** each authenticates as its own identity, mismatched member and token pairs receive HTTP 403, and unrelated MCP servers remain configured

### Requirement: Codex readiness and removal
Codex SHALL follow external pane readiness, lineage and liveness rules. The host SHALL maintain private 0600 registry credentials while active and revoke access and clean member files on removal or orderly teardown.

#### Scenario: Authenticated startup
- **WHEN** authenticated MCP activity arrives during startup
- **THEN** the add succeeds without waiting for a WebSocket join

#### Scenario: Startup deadline
- **WHEN** no authenticated activity arrives by the external readiness deadline
- **THEN** a live pane stays registered but an exited pane fails its add and loses its registration and credentials

#### Scenario: Removal
- **WHEN** an authorized ancestor kicks Codex or the host detects pane exit
- **THEN** the host closes any remaining pane, removes credentials and spill files, and propagates departure
