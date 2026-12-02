# Spec Delta

## ADDED Requirements

### Requirement: Megamind prompt describes skill grants
The Megamind contribution and the batch tool guidance SHALL describe the per-task `skills` field as the way to give a subagent a skill it does not declare, using skill names from the parent's available skills. They SHALL NOT instruct the orchestrator to pass skill file paths in task text for that purpose.

#### Scenario: Prompt points to the skills field
- **WHEN** Megamind's prompt is assembled
- **THEN** it explains that skills missing from an agent's declared skills can be granted by name through a task's `skills` field

#### Scenario: Path-in-prompt guidance is gone
- **WHEN** Megamind's prompt is assembled
- **THEN** it does not instruct passing a skill's path in task text
