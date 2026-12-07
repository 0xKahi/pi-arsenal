# Spec Delta

## MODIFIED Requirements

### Requirement: p2p_council config section with disabled default

The extension configuration SHALL include a `p2p_council` section with `enabled` (default `false`), `layout` (`inline` or `overlay`, default `inline`), `externalHarnesses` (allowed external harnesses, currently `"claude"`, default `[]`), and optional `variants` (`pi` and `claude` named maps). Global and trusted-project layers SHALL merge with project overrides, including nested merging of `variants.pi` and `variants.claude`.

#### Scenario: Default is disabled
- **WHEN** no configuration file sets `p2p_council`
- **THEN** the feature is disabled, its modal layout resolves to `inline`, `externalHarnesses` resolves to `[]`, and `variants` resolves to empty maps

#### Scenario: Project override
- **WHEN** global config sets `p2p_council.enabled: false`, `p2p_council.layout: inline`, and `variants.pi.fast`, and a trusted project's config sets `p2p_council.enabled: true`, `p2p_council.layout: overlay`, and `variants.pi.deep`
- **THEN** the feature is enabled with overlay modal presentation and both `variants.pi.fast` and `variants.pi.deep` are available

#### Scenario: Invalid layout
- **WHEN** configuration sets `p2p_council.layout` to a value other than `inline` or `overlay`
- **THEN** configuration validation fails with an error identifying the invalid value

#### Scenario: Invalid external harness or variant shape
- **WHEN** configuration sets `p2p_council.externalHarnesses` to an unsupported harness name or defines a `variants.pi` entry missing `provider` or `modelId`
- **THEN** configuration validation fails with an error identifying the invalid configuration entry

#### Scenario: Legacy config does not enable the council
- **WHEN** configuration contains `p2p_hub.enabled: true` but does not enable `p2p_council`
- **THEN** the p2p-council feature remains disabled and the legacy section is not treated as a council configuration alias
