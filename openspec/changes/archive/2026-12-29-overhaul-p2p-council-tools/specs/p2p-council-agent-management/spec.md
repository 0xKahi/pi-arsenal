# Spec Delta

## MODIFIED Requirements

### Requirement: Agent add member via p2p_council

Connected agents in a supported terminal multiplexer SHALL be able to add one or more members in a single `p2p_council__add({ members: [...] })` codemode call (`tools.p2p_council.add`). Each member entry specifies `name`, optional `harness` (`"pi"`, `"claude"`, `"gemini"`, or `"codex"`, defaulting to `"pi"`), optional `role`, optional `cwd` (defaulting to caller cwd), and optional `variant` (defaulting to `"default"`). Execution SHALL route through the council host and report per-member outcomes.

#### Scenario: Adding a Pi member with default harness and variant
- **WHEN** a connected Pi agent calls `p2p_council__add({ members: [{ name: "worker", role: "implement tests" }] })`
- **THEN** the host spawns a Pi pane configured to auto-join the council as `worker` with role `"implement tests"`, waits until `worker` registers, and returns a success result for `worker`

#### Scenario: Pi join times out after pane spawn
- **WHEN** a spawned Pi process does not complete council registration within the bounded join timeout
- **THEN** the host reports a per-member timeout, clears the pending registration, and closes the spawned pane

#### Scenario: Adding a member with a configured variant
- **WHEN** an agent calls `p2p_council__add({ members: [{ name: "coder", harness: "pi", variant: "variant1" }] })` and `variant1` is configured under `variants.pi`
- **THEN** the spawned Pi process is launched with the variant's configured provider, model ID, and reasoning level

#### Scenario: Adding a Gemini member with a configured variant
- **WHEN** an agent calls `p2p_council__add({ members: [{ name: "gem", harness: "gemini", variant: "fast" }] })` while `"gemini"` is in `externalHarnesses` and `fast` is configured under `variants.gemini`
- **THEN** the host spawns an `agy` pane configured with the `fast` variant's model and effort and registers `gem` with `harness: "gemini"`

#### Scenario: Rejecting disallowed harness or unknown variant
- **WHEN** an agent requests `harness: "claude"`, `harness: "gemini"` or `harness: "codex"` while that harness is not in `externalHarnesses`, or requests a variant name not defined for that harness
- **THEN** that member entry fails with a clear validation error listing allowed harnesses or variants without crashing the batch

#### Scenario: Partial batch failure
- **WHEN** a batch `add` contains one valid member and one member with an invalid variant
- **THEN** the valid member is spawned and registered while the invalid entry returns an error in the per-member batch result

### Requirement: Agent kick member and lineage hierarchy

Connected agents in a supported terminal multiplexer SHALL be able to kick one or more members via `p2p_council__kick({ members: [{ name }] })` (`tools.p2p_council.kick`). Each spawned member SHALL record its full `lineage` of ancestor agent names. An agent SHALL be permitted to kick a target if and only if the caller's name appears in the target's `lineage`. Kicking a member SHALL close its pane, clean up any temp MCP config and session settings files, remove it from the council, and report the kicked member's harness in the per-member result without broadcasting a kick steer notice.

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
