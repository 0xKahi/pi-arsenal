# Spec Delta

## MODIFIED Requirements

### Requirement: Council pane layout configuration

Runtime validation and the published JSON schema SHALL accept `p2p_council.councilLayout` with optional `layout` (`"default"` or `"float"`, default `"default"`) and optional `float` (`width` in `(0, 1]` default `0.7`, `height` in `(0, 1]` default `0.7`, and `layout` `"vertical"`, `"horizontal"`, `"snap-left"` or `"snap-right"` default `"vertical"`). Global and trusted-project configs SHALL nested-merge `councilLayout` and `councilLayout.float`.

#### Scenario: Partial float configuration uses defaults
- **WHEN** configuration sets `p2p_council.councilLayout` to `{ "layout": "float" }` without specifying `float`
- **THEN** validation succeeds and resolves `councilLayout.float` to `{ width: 0.7, height: 0.7, layout: "vertical" }`

#### Scenario: Project override merges councilLayout.float fields
- **WHEN** global config sets `councilLayout: { layout: "float", float: { width: 0.8, height: 0.6, layout: "horizontal" } }` and a trusted project sets `councilLayout: { float: { width: 0.5 } }`
- **THEN** the resolved `councilLayout` is `{ layout: "float", float: { width: 0.5, height: 0.6, layout: "horizontal" } }`

#### Scenario: Invalid councilLayout mode or float dimensions
- **WHEN** configuration sets `councilLayout.layout` to an unsupported string (including `"snap-left"` or `"snap-right"`), `councilLayout.float.layout` to an unsupported value, or `width`/`height` to `0`, a negative number, or a number greater than `1`
- **THEN** configuration validation fails with an error identifying the invalid field

#### Scenario: Fixed side presets
- **WHEN** global or trusted-project configuration sets `councilLayout.layout` to `float` and `councilLayout.float.layout` to `snap-left` or `snap-right` without dimensions
- **THEN** runtime validation and the published schema accept the selection without requiring dimensions

#### Scenario: Project selects a preset over a centered float
- **WHEN** a trusted project sets only `councilLayout.float.layout` to `snap-right` over a global centered float with width 0.8, height 0.6 and vertical splits
- **THEN** the preset replaces the vertical direction and retains the global dimensions without using them for placement or splits
