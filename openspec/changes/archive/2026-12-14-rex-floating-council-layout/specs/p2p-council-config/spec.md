# Spec Delta

## MODIFIED Requirements

### Requirement: p2p_council config section with disabled default

The extension configuration SHALL include a `p2p_council` section with `enabled` (default `false`), `layout` (`inline` or `overlay`, default `inline`), `councilLayout` (default `"default"` pane layout), `externalHarnesses` (`"claude"` and `"gemini"`, default `[]`), and optional `variants` (`pi`, `claude`, `gemini`). Global and trusted-project layers SHALL merge with project overrides, including nested merging of `councilLayout` and `variants`.

#### Scenario: Default is disabled
- **WHEN** no configuration file sets `p2p_council`
- **THEN** the feature is disabled, its modal layout resolves to `inline`, `councilLayout` resolves to `{ layout: "default", float: { width: 0.7, height: 0.7, layout: "vertical" } }`, `externalHarnesses` resolves to `[]`, and `variants` resolves to empty maps for `pi`, `claude`, and `gemini`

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

### Requirement: Council pane layout configuration

Runtime validation and the published JSON schema SHALL accept `p2p_council.councilLayout` with optional `layout` (`"default"` or `"float"`, default `"default"`) and optional `float` (`width` in `(0, 1]` default `0.7`, `height` in `(0, 1]` default `0.7`, and `layout` `"vertical"` or `"horizontal"` default `"vertical"`). Global and trusted-project configs SHALL nested-merge `councilLayout` and `councilLayout.float`.

#### Scenario: Partial float configuration uses defaults
- **WHEN** configuration sets `p2p_council.councilLayout` to `{ "layout": "float" }` without specifying `float`
- **THEN** validation succeeds and resolves `councilLayout.float` to `{ width: 0.7, height: 0.7, layout: "vertical" }`

#### Scenario: Project override merges councilLayout.float fields
- **WHEN** global config sets `councilLayout: { layout: "float", float: { width: 0.8, height: 0.6, layout: "horizontal" } }` and a trusted project sets `councilLayout: { float: { width: 0.5 } }`
- **THEN** the resolved `councilLayout` is `{ layout: "float", float: { width: 0.5, height: 0.6, layout: "horizontal" } }`

#### Scenario: Invalid councilLayout mode or float dimensions
- **WHEN** configuration sets `councilLayout.layout` to an unsupported string, `councilLayout.float.layout` to a value other than `"vertical"` or `"horizontal"`, or `width`/`height` to `0`, a negative number, or a number greater than `1`
- **THEN** configuration validation fails with an error identifying the invalid field
