# Spec Delta

## MODIFIED Requirements

### Requirement: p2p_council config section with disabled default

The extension configuration SHALL include a `p2p_council` section with `enabled` (default `false`), `layout` (`inline` or `overlay`, default `inline`), `councilLayout` (default `"default"` pane layout), `externalHarnesses` (`"claude"`, `"gemini"` and `"codex"`, default `[]`), and optional `variants` (`pi`, `claude`, `gemini`, `codex`). Global and trusted-project layers SHALL merge with project overrides, including nested merging of `councilLayout` and `variants`.

#### Scenario: Default is disabled
- **WHEN** no configuration file sets `p2p_council`
- **THEN** the feature is disabled, its modal layout resolves to `inline`, `councilLayout` resolves to `{ layout: "default", float: { width: 0.7, height: 0.7, layout: "vertical" } }`, `externalHarnesses` resolves to `[]`, and `variants` resolves to empty maps for `pi`, `claude`, `gemini`, and `codex`

#### Scenario: Project override
- **WHEN** global config sets `p2p_council.enabled: false`, `p2p_council.layout: inline`, `variants.pi.fast`, and `variants.gemini.fast`, and a trusted project's config sets `p2p_council.enabled: true`, `p2p_council.layout: overlay`, `variants.pi.deep`, and `variants.gemini.deep`
- **THEN** the feature is enabled with overlay modal presentation and both `fast` and `deep` variants are available under `variants.pi` and `variants.gemini`

#### Scenario: Enabling gemini external harness with variants
- **WHEN** configuration sets `p2p_council.externalHarnesses` to `["gemini"]` (or `["claude", "gemini"]`) and defines `variants.gemini` entries with optional `model` and `effort` (`low`, `medium`, `high`, `xhigh`, or `max`)
- **THEN** configuration validation succeeds and preserves the configured `gemini` harness allowlist and variants

#### Scenario: Invalid layout
- **WHEN** configuration sets `p2p_council.layout` to a value other than `inline` or `overlay`
- **THEN** configuration validation fails with an error identifying the invalid value

#### Scenario: Invalid external harness or variant shape
- **WHEN** configuration sets `p2p_council.externalHarnesses` to an unsupported harness name, defines a `variants.pi` entry missing `provider` or `modelId`, or defines a `variants.gemini` entry with an unsupported `effort` value
- **THEN** configuration validation fails with an error identifying the invalid configuration entry

#### Scenario: Legacy config does not enable the council
- **WHEN** configuration contains `p2p_hub.enabled: true` but does not enable `p2p_council`
- **THEN** the p2p-council feature remains disabled and the legacy section is not treated as a council configuration alias

## ADDED Requirements

### Requirement: Codex variant configuration
The system SHALL accept named `variants.codex` entries with optional nonblank model ID and optional effort from `none`, `minimal`, `low`, `medium`, `high`, or `xhigh`. Trusted project entries SHALL replace same-name global Codex entries without changing other names. Defining variants SHALL NOT enable Codex.

#### Scenario: Project replaces one variant
- **WHEN** global Codex variants include fast and review and a trusted project redefines review with only effort high
- **THEN** fast is preserved and review inherits its model from Codex, not the global review entry

#### Scenario: Whitespace-only model
- **WHEN** a Codex model ID contains only whitespace
- **THEN** validation rejects the model field

#### Scenario: Unsupported effort
- **WHEN** a Codex variant uses effort max
- **THEN** validation identifies the invalid effort without changing Claude or Gemini validation
