# Spec Delta

## MODIFIED Requirements

### Requirement: Runtime rebinding and detached-runtime handling

The process-scoped connection SHALL allow at most one current extension runtime binding. Rebinding SHALL replace stale API, session context, event, and UI references with those from the current runtime and SHALL publish current idle, model, and context information. While no runtime is attached, inbound chat messages SHALL remain queued for delivery after attachment, remote prompt requests SHALL receive a prompt-response error indicating temporary runtime unavailability, and pending runtime-owned prompt operations SHALL terminate rather than survive into an unrelated runtime. If no replacement runtime attaches within a bounded handoff interval, the process-scoped connection SHALL shut down cleanly.

#### Scenario: Replacement runtime binds
- **WHEN** a replacement enabled runtime starts while the process-scoped service is connected
- **THEN** it becomes the sole active binding, receives queued chat messages via idle-batched delivery, and publishes status using the replacement session's current model and context

#### Scenario: Chat arrives during runtime handoff
- **WHEN** a council member sends chat while the connected process has no attached extension runtime during replacement
- **THEN** the message remains queued and is delivered once the replacement runtime binds, without creating a duplicate council member

#### Scenario: Prompt arrives during runtime handoff
- **WHEN** a member sends a synchronous remote prompt while the target process has no attached extension runtime
- **THEN** the target remains connected and promptly returns an error indicating that its runtime is temporarily unavailable

#### Scenario: Replacement runtime never attaches
- **WHEN** an extension runtime shuts down for replacement but no enabled replacement binds within the handoff interval
- **THEN** the process-scoped connection closes cleanly and does not remain as a ghost host or client

## REMOVED Requirements

### Requirement: Council join and kick membership notices
**Reason**: Agents already discover current council membership through `p2p_ls`, and roster updates keep the status widget live; broadcasting join and kick steer notices adds redundant context noise to peers.
**Migration**: Inspect current council membership via `p2p_ls` instead of relying on automatic join or kick steer notices.
