# Spec Delta

## ADDED Requirements

### Requirement: Child list row shows additive granted skills
When a child's latest resumable interaction on the active parent branch recorded orchestrator-granted skills that its definition does not already declare, its row SHALL show a line directly beneath the child session id reading `+ skills · [<names>]`, styled like the batch row's granted-skills line. The line SHALL list only those additive skills and SHALL be omitted when there are none.

#### Scenario: Row shows additive skills under the session id
- **WHEN** a listed child's latest resumable interaction on the active branch was granted skills `a` and `b` that its definition does not declare
- **THEN** its row shows `+ skills · [a, b]` on the line directly beneath its session id

#### Scenario: No additive skills
- **WHEN** a listed child has no granted skills, or every granted skill is already declared by its definition
- **THEN** its row shows no `+ skills` line

#### Scenario: Grants from an abandoned branch are not shown
- **WHEN** a child was granted a skill only in an interaction on a parent branch that is no longer active
- **THEN** that skill is not shown in the child's row

#### Scenario: Unavailable child still shows its grants
- **WHEN** a listed child's session file cannot be read and its latest interaction recorded additive skills
- **THEN** the row is marked unavailable and still shows its `+ skills` line

#### Scenario: Skill names cannot corrupt the row
- **WHEN** a granted skill name contains control characters or the line exceeds the available width
- **THEN** the names are sanitized and the line is width-bounded like other row lines
