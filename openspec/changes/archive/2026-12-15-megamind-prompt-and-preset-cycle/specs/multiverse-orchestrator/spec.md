# Spec Delta

## ADDED Requirements

### Requirement: Megamind prompt enforces a delegation gate
The built-in Megamind prompt SHALL include an authoritative `<delegation_gate>` requiring delegation to provide a material advantage over direct execution, stating that independence alone does not justify parallel delegation, requiring each additional agent to provide a material benefit, keeping tightly coupled work (including implementation and its tests) in one lane unless independent validation adds material value, and prioritizing efficiency over maximal parallelism.

#### Scenario: Delegation gate is present in assembled prompt
- **WHEN** Megamind's prompt is assembled for an eligible parent turn
- **THEN** the workflow includes `<delegation_gate>` with positive delegation triggers, direct-execution criteria, coupling rules, and efficiency-over-parallelism priority

#### Scenario: Prompt does not mandate unconditional parallel delegation
- **WHEN** Megamind's prompt is assembled
- **THEN** neither the intro, workflow, nor spawn tool guide instructs dispatching independent work in parallel merely because it is independent or treating delegation as the unconditional default

### Requirement: Megamind prompt enforces binding lane fitness and delegation contract
The built-in Megamind prompt SHALL include `<lane_fitness>` stating that agent metadata `Permissions` override the `<tools>` list, `AVOID WHEN` rules are hard exclusions, granted skills or tools never override lane or permission boundaries, and tasks with no fitting specialist SHALL be executed directly. It SHALL also include `<delegation_contract>` requiring each delegated task to specify a bounded goal, allowed scope, validation owner, and required inputs.

#### Scenario: Lane fitness binds permissions over tools
- **WHEN** Megamind's prompt is assembled
- **THEN** `<subagents>` and `<lane_fitness>` state that `Permissions` override `<tools>` (including `read_only` agents with `bash`) and that unmatched tasks fall back to direct execution

#### Scenario: Delegation contract specifies required task brief fields
- **WHEN** Megamind's prompt is assembled
- **THEN** `<delegation_contract>` requires every delegated task to state a bounded goal and done-criteria, allowed scope, validation owner, and required inputs
