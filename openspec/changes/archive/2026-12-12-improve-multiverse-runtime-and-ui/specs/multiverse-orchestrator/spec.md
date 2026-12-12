## MODIFIED Requirements

### Requirement: Megamind prompt reflects the live roster
The Megamind contribution SHALL be assembled before each applicable run from the enabled in-memory roster without reloading definitions or re-resolving availability, and SHALL NOT advertise disabled or invalid targets. It SHALL state the effective concurrency and real per-batch task limit accurately and use parent-facing names and metadata, not child prompt bodies or generated tool lists.

#### Scenario: Roster changes
- **WHEN** the enabled valid roster differs between sessions
- **THEN** each Megamind prompt describes only its own live roster

#### Scenario: No usable subagent
- **WHEN** no subagent definition is enabled and valid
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
- **WHEN** the same roster and limits are used for repeated turns
- **THEN** the produced prompt text is identical each time

## ADDED Requirements

### Requirement: Static Megamind prompt text is reused
Prompt text independent of the roster and limits SHALL be built once and reused, while roster and limit sections reflect current state each turn.

#### Scenario: Static text reused
- **WHEN** repeated turns use the same roster and limits
- **THEN** the produced prompt is identical and static text is not rebuilt
