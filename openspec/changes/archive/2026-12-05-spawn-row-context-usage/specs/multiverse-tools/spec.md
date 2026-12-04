# Spec Delta

## ADDED Requirements

### Requirement: Settled task rows show child context usage
Once a task settles, its activity line SHALL end with the child's context occupancy on its current branch as `<percent>%/<window>`, with the percent to one decimal and the window in compact token units, separated from the status like other segments. It SHALL be styled like the elapsed timer below 30%, as a warning from 30%, and as an error from 70%. Queued or running rows, and rows whose window or tokens are unknown, SHALL omit it. The value SHALL never reach model-facing content.

#### Scenario: Replied task shows context usage
- **WHEN** a task replies and its child's branch occupies 49,500 tokens of a 500,000-token context window
- **THEN** its activity line reads `<n> tools · ↩ replied · 9.9%/500k`

#### Scenario: Million-token window is compact
- **WHEN** a settled child's model has a 1,000,000-token context window
- **THEN** the window segment is shown as `1.0M`

#### Scenario: Low usage matches timer style
- **WHEN** a settled child's context occupancy is below 30%
- **THEN** the context segment is styled the same as the row's elapsed timer

#### Scenario: Warning threshold
- **WHEN** a settled child's context occupancy is at least 30% and below 70%
- **THEN** the context segment is styled as a warning

#### Scenario: Error threshold
- **WHEN** a settled child's context occupancy is at least 70%
- **THEN** the context segment is styled as an error

#### Scenario: Usage is cumulative across resumes
- **WHEN** a child is continued in a later batch and settles again
- **THEN** its row shows the occupancy of the child's whole current branch, not only tokens from the latest interaction

#### Scenario: Unsettled rows omit context usage
- **WHEN** a task is queued or still running
- **THEN** its activity line shows no context segment

#### Scenario: Unknown usage is omitted
- **WHEN** a settled child's context window or token count is unknown
- **THEN** its activity line shows no context segment and no placeholder

#### Scenario: Context usage survives reload
- **WHEN** a settled batch is rendered from persisted tool details
- **THEN** each row whose interaction recorded context usage still shows the same segment

#### Scenario: Older persisted results still render
- **WHEN** a settled batch persisted before context usage was recorded is rendered
- **THEN** its rows render without a context segment and without error

#### Scenario: Model-facing result is unchanged
- **WHEN** a batch settles
- **THEN** the model-facing result envelope contains no context usage
