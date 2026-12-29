# Spec Delta

## ADDED Requirements

### Requirement: Megamind stays active when a preset empties the roster
When the active preset disables every agent that `subagents` leaves available, Megamind SHALL remain selectable and active, and the batch tool SHALL remain active. The Megamind contribution SHALL state that no subagents are available and that work is to be done directly.

#### Scenario: Preset disables every agent
- **WHEN** a Megamind parent runs under a preset that disables every available agent
- **THEN** the prompt names no agents, says none are available and instructs direct execution, and Megamind and the batch tool remain active

#### Scenario: Fresh session starts on such a preset
- **WHEN** a fresh parent with a Megamind preference starts with that preset as `defaultPreset`
- **THEN** it starts as Megamind without a fallback-to-Default notice

#### Scenario: Spawn attempted with an empty roster
- **WHEN** Megamind submits a create task under that preset
- **THEN** the call is rejected before dispatch and identifies the unavailable agent

## MODIFIED Requirements

### Requirement: Megamind prompt reflects the live roster
The Megamind contribution SHALL be assembled before each applicable run from the enabled in-memory roster, less any agents the active preset disables, without reloading definitions, and SHALL NOT advertise disabled or invalid targets. It SHALL state the effective concurrency and real per-batch task limit accurately and use parent-facing names and metadata, not child prompt bodies or generated tool lists.

#### Scenario: Roster changes
- **WHEN** the enabled valid roster differs between sessions
- **THEN** each Megamind prompt describes only its own live roster

#### Scenario: No usable subagent
- **WHEN** no subagent definition is valid and enabled in `subagents`, regardless of the active preset
- **THEN** Megamind falls back to Default, the batch tool remains inactive, and the user is informed

#### Scenario: Unknown names do not exclude
- **WHEN** an agent lists tool or skill names that are unknown
- **THEN** the agent is still advertised

#### Scenario: Real limits stated
- **WHEN** concurrency is 3 and the batch limit is 10 tasks
- **THEN** the prompt states both numbers

#### Scenario: Current prompt configuration
- **WHEN** the configuration provider reports a different concurrency value before a Megamind turn
- **THEN** the prompt reflects that value while its unchanged static text is reused rather than rebuilt

#### Scenario: Identical prompt output
- **WHEN** the same effective roster and limits are used for repeated turns
- **THEN** the produced prompt text is identical each time

#### Scenario: Preset switch changes the roster
- **WHEN** the user switches to a preset that disables visualizer between Megamind turns
- **THEN** the next turn's prompt omits visualizer and still describes the other available agents

### Requirement: Parent-agent selection is durable and append-only
Each explicit parent-agent switch SHALL append an `arsenal-parent-agent` custom entry naming `default` or `megamind`. On a parent session start or reload, the system SHALL restore the last physically recorded syntactically valid selection in the session file, irrespective of the active conversation branch. When no selection entry exists, the configured `defaultAgent` SHALL apply. When `subagents` leaves enabled Multiverse with no available subagent, the runtime SHALL fall back to Default and notify the user without rewriting the recorded preference. When Multiverse is disabled, activation SHALL use Default without restoring preferences, issuing roster diagnostics, rewriting saved entries, or registering the Multiverse command and key-event entry points.

#### Scenario: Switch to Megamind persists
- **WHEN** the user switches a parent session to Megamind and later reopens it
- **THEN** Megamind is restored from the latest parent-agent entry

#### Scenario: Later switch wins
- **WHEN** a session contains several parent-agent entries
- **THEN** the last physically recorded valid entry determines the current parent persona

#### Scenario: No recorded selection
- **WHEN** a parent session contains no parent-agent entry
- **THEN** the configured default parent persona is used when eligible, otherwise Default is used with a notice

#### Scenario: Recorded Megamind currently unavailable
- **WHEN** the latest recorded selection is Megamind but `subagents` leaves no valid subagent available in enabled Multiverse, regardless of the active preset
- **THEN** the runtime uses Default, preserves the recorded preference for a future eligible reopen, and informs the user

#### Scenario: Disabled preference remains stored
- **WHEN** Multiverse is disabled in a session with a recorded Megamind preference
- **THEN** it uses Default without restoring or rewriting that preference and without issuing a roster warning
