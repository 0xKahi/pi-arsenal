# Spec Delta

## ADDED Requirements

### Requirement: Preset prompt discovery
Multiverse SHALL discover optional Markdown files directly under `extensions/pi-arsenal/system-prompts/` in the global Pi agent directory and in a trusted project's `.pi/` directory at activation. It SHALL match the exact filename stem to a configured preset name. A matching trusted project file SHALL shadow the global file even if disabled or invalid.

#### Scenario: Project override disables a global prompt
- **WHEN** a trusted project disables `codex-megamind.md` and the global copy is enabled
- **THEN** neither body contributes instructions

#### Scenario: Untrusted project
- **WHEN** a project is untrusted
- **THEN** its prompt directory is not read and eligible global prompts remain available

#### Scenario: No match
- **WHEN** a directory is absent or the only filename differs in case from the preset
- **THEN** there is no contribution from that source and no missing-match warning

#### Scenario: Reload after editing
- **WHEN** a user changes an enabled file and reloads the extension
- **THEN** the next eligible run uses the new contents rather than the cached copy

### Requirement: Strict preset prompt format
Each file SHALL have YAML frontmatter containing only required `section` (string matching `^[a-z][a-z0-9_-]*$`) and `enabled` (boolean). Disabled files SHALL contribute nothing. Enabled files SHALL have a nonblank Markdown body. Unreadable or invalid inputs SHALL be skipped with a warning once per source and reason per activation, without interrupting other prompts or runs.

#### Scenario: Invalid declaration
- **WHEN** a matching file has a missing field, extra field, quoted boolean, invalid section name or empty enabled body
- **THEN** the user receives a diagnostic identifying the file and reason and Megamind still runs

#### Scenario: Toggle off
- **WHEN** valid frontmatter declares `enabled: false`
- **THEN** the body is ignored even if empty

### Requirement: Additive Megamind preset instructions
Only enabled Multiverse parent runs using Megamind and a named preset SHALL include the matching enabled body exactly once in the declared unused custom section. Multiverse SHALL preserve the built-in role and other sections, skipping reserved or occupied targets with a warning once per file and reason per activation.

#### Scenario: Matching preset
- **WHEN** consecutive Megamind runs select `codex-megamind` with an enabled `codex-megamind.md` targeting `orchestrator_role_hint`
- **THEN** each effective prompt includes one such section containing only the body alongside the built-in role

#### Scenario: Protected target
- **WHEN** the target names a Pi core section, `orchestrator_role` or a section already supplied by another extension
- **THEN** its content remains unchanged and the preset contribution is skipped with a warning

#### Scenario: Selection changes
- **WHEN** the parent changes presets or returns to the built-in baseline
- **THEN** the next run contains only the newly applicable contribution, if any, and baseline never matches `default.md`

#### Scenario: Ineligible run
- **WHEN** the persona switches to Default, Multiverse is disabled or a child runs
- **THEN** no preset prompt is included, even if a prior parent turn included one
