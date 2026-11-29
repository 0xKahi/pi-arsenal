# ask-user-config Specification

## Purpose

Gates the `ask_user` tool behind an opt-in `ask_user` configuration section that follows pi-arsenal's layered global and trusted-project configuration and per-session tool activation.

## Requirements

### Requirement: ask_user config section with disabled default
The extension configuration SHALL include an `ask_user` section with an `enabled` boolean defaulting to `false`.

#### Scenario: Default is disabled
- **WHEN** no configuration file sets `ask_user`
- **THEN** the resolved `ask_user.enabled` value is `false`

#### Scenario: Invalid enabled value
- **WHEN** configuration sets `ask_user.enabled` to a non-boolean value
- **THEN** configuration validation fails with an error identifying the invalid value

### Requirement: Layered trusted configuration
The `ask_user` section SHALL be merged from defaults, then global configuration, then trusted project configuration, with later values overriding earlier ones. Project-local configuration SHALL be ignored when the project is untrusted.

#### Scenario: Trusted project enables the tool
- **WHEN** global configuration sets `ask_user.enabled: false` and a trusted project's configuration sets `ask_user.enabled: true`
- **THEN** the resolved `ask_user.enabled` value is `true` for sessions in that project

#### Scenario: Untrusted project ignored
- **WHEN** a project is not trusted and its configuration sets `ask_user.enabled: true` with no global override
- **THEN** the resolved `ask_user.enabled` value is `false`

### Requirement: Per-session tool availability
On every session start (startup, new, resume, fork, reload), the extension SHALL make `ask_user` available to the model only when the resolved `ask_user.enabled` value is `true`, and SHALL remove it from the model's active tools otherwise.

#### Scenario: Disabled by default
- **WHEN** a session starts without enabling `ask_user`
- **THEN** `ask_user` is not among the model's active tools

#### Scenario: Enabled
- **WHEN** a session starts with `ask_user.enabled: true`
- **THEN** `ask_user` is among the model's active tools

#### Scenario: Configuration change between sessions
- **WHEN** `ask_user.enabled` changes between one session start and the next in the same process
- **THEN** the new session's active tools reflect the newly resolved value

### Requirement: History rendering while disabled
Recorded `ask_user` calls and results in restored session history SHALL render with the tool's custom transcript rendering regardless of whether `ask_user` is enabled for the current session.

#### Scenario: Restored history after disabling
- **WHEN** a session containing an `ask_user` call is resumed with `ask_user.enabled: false`
- **THEN** the call and result render with the tool's custom rendering and the tool is not available to the model

### Requirement: Published config schema
The published JSON config schema SHALL describe the `ask_user` section and its `enabled` property.

#### Scenario: Schema includes ask_user
- **WHEN** the published config schema is inspected
- **THEN** it defines an `ask_user` object with a boolean `enabled` property
