# Spec Delta

## MODIFIED Requirements

### Requirement: V1 skill scope
V1 bundled definitions SHALL declare no skills, and SDK-created children SHALL receive no ambient skills through their resource loader; the only skills beyond a definition's declared skills an SDK child may receive are those the orchestrator explicitly grants through the batch tool. Skill names SHALL remain parseable and deduplicated, but V1 SHALL NOT require skill resolution, missing-skill diagnostics, or interception of undeclared skill commands in directly reopened sessions.

#### Scenario: Bundled child has no loaded skills
- **WHEN** an SDK child is created from a bundled V1 definition without any granted skills
- **THEN** its resource loader exposes no ambient skills

#### Scenario: Granted skills are the only additions
- **WHEN** an SDK child is created from a bundled V1 definition with granted skills
- **THEN** its available skills are exactly the granted skills

#### Scenario: Skill commands are not a V1 enforcement surface
- **WHEN** a directly reopened child receives a skill command
- **THEN** V1 provides no Multiverse skill-command interception guarantee
