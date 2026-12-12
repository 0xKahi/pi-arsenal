# Spec Delta

## ADDED Requirements

### Requirement: Pi variant preset configuration
Runtime validation and the published configuration schema SHALL support optional nonblank string `p2p_council.variants.pi.<name>.multiversePreset` while retaining required provider and modelId, optional reasoning, and whole-variant replacement. Validation SHALL NOT require a matching preset on the host.

#### Scenario: Name resolved elsewhere
- **WHEN** a valid Pi variant supplies a preset known only in the member workspace or the literal `default`
- **THEN** validation accepts and preserves the selector

#### Scenario: Invalid selector
- **WHEN** a Pi variant specifies a non-string, empty or whitespace-only selector
- **THEN** validation identifies the invalid field

#### Scenario: Trusted replacement omits selector
- **WHEN** a trusted project replaces a global Pi variant with one omitting multiversePreset
- **THEN** the replacement does not inherit the global selector
