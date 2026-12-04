# Spec Delta

## ADDED Requirements

### Requirement: Per-interaction usage telemetry
The usage recorded for a child interaction SHALL count only model usage produced during that interaction: the number of assistant responses, input tokens, output tokens, and cost. It SHALL NOT include usage from earlier interactions in the same child session or from branches the session is no longer on. An interaction that ends aborted or failed SHALL report the usage spent before it stopped.

#### Scenario: New child, single interaction
- **WHEN** a new child completes one interaction that makes two model requests
- **THEN** that interaction's telemetry reports two requests and the summed tokens and cost of those two responses

#### Scenario: Continued child
- **WHEN** a child that already completed an earlier interaction is continued and completes a second interaction
- **THEN** the second interaction's telemetry reports only the second interaction's usage, not the earlier interaction's usage added to it

#### Scenario: Rewound child
- **WHEN** a child is resumed from an earlier checkpoint so that a later branch is abandoned, and the new interaction completes
- **THEN** the new interaction's telemetry excludes usage recorded on the abandoned branch

#### Scenario: Aborted interaction
- **WHEN** an interaction is aborted after at least one model response finished
- **THEN** its telemetry reports the usage of the responses that finished before the abort

#### Scenario: Batch totals
- **WHEN** a batch's per-task telemetry is summed into the run manifest
- **THEN** the total equals the sum of each interaction's own usage, with no interaction's usage counted more than once
