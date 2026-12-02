# Spec Delta

## ADDED Requirements

### Requirement: Children load granted skills
A child interaction SHALL load the skills its definition declares plus its effective granted skills. Granted skills SHALL be the parent's loaded skill definitions, so a skill contributed to the parent by an extension is grantable even if the child's own resource discovery would not find it. A granted skill SHALL appear in the child's available skills exactly once.

#### Scenario: Granted skill is available to the child
- **WHEN** a task grants a skill the child's definition does not declare
- **THEN** that skill is listed in the child's available skills for the interaction

#### Scenario: Extension-provided parent skill is grantable
- **WHEN** a task grants a skill that only an extension in the parent session provides
- **THEN** the child receives that skill for the interaction

#### Scenario: Grant overlapping the definition
- **WHEN** a task grants a skill the child's definition already declares
- **THEN** the child has that skill once

### Requirement: Granted skills follow the parent branch
Each child interaction SHALL record its effective granted skills in the branch-scoped parent tool-result details alongside its checkpoint. Continuing a child SHALL restore the granted skills recorded for that child on the active parent branch, unioned with any skills the continue task grants. Grants recorded only on another parent branch SHALL NOT be restored.

#### Scenario: Grant persists across continue
- **WHEN** a child created with a granted skill is later continued without `skills`
- **THEN** the continued interaction still has that skill

#### Scenario: Continue extends grants
- **WHEN** a continue task grants a skill not previously granted
- **THEN** the interaction has both the earlier and the new grants, and later continues restore both

#### Scenario: Grant from another branch is not restored
- **WHEN** the parent navigates to a branch before a skill was granted and continues the child
- **THEN** that skill is not restored

### Requirement: Stale granted skills are dropped
When a restored granted skill no longer resolves against the parent's loaded skills, the interaction SHALL proceed without it rather than fail. The dropped names SHALL be recorded for user-facing presentation only and SHALL NOT appear in model-facing content, and they SHALL NOT be recorded as granted for that interaction.

#### Scenario: Removed skill does not fail continue
- **WHEN** a child is continued and one of its recorded granted skills is no longer loaded in the parent
- **THEN** the interaction runs without that skill and the task does not fail on its account

#### Scenario: Dropped skill is not restored later
- **WHEN** a skill was dropped from an interaction and the child is continued again without granting it
- **THEN** the skill is not restored even if it has become available again
