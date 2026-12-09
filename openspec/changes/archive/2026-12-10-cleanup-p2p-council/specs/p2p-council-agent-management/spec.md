# Spec Delta

## ADDED Requirements

### Requirement: Concurrent batch member readiness

When a `p2p_council(action: "add", members: [...])` call adds multiple members, the host SHALL serialize only multiplexer pane splits and pane recording to preserve column ordering and SHALL await member readiness concurrently across the batch.

#### Scenario: Batch add awaits readiness concurrently
- **WHEN** a connected agent adds multiple members in a single `p2p_council(action: "add", members: [...])` call
- **THEN** the host opens and records each pane sequentially in split order without waiting for earlier members to finish registering, and awaits readiness for all spawned members concurrently

#### Scenario: Failed member cleans up its recorded pane without blocking siblings
- **WHEN** one member in a concurrent batch `add` times out or fails readiness while sibling members succeed
- **THEN** the host closes and removes the failed member's recorded pane while reporting success for the sibling members
