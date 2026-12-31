# Spec Delta

## ADDED Requirements

### Requirement: Council widget initial view

Runtime validation and the published configuration schema SHALL accept optional `p2p_council.widget.default_view` with values `full` or `compact`, defaulting to `full`. Global and trusted-project layers SHALL merge widget settings by field. This option SHALL NOT enable the council.

#### Scenario: Existing configuration
- **WHEN** no layer sets the initial view
- **THEN** the resolved default is full

#### Scenario: Inheritance and override
- **WHEN** global configuration selects compact and a trusted project supplies an empty widget object
- **THEN** compact remains the initial view
- **AND** an explicit project value of full overrides compact

#### Scenario: Invalid view
- **WHEN** configuration supplies `mini` for the default view
- **THEN** validation rejects it and identifies `p2p_council.widget.default_view`
