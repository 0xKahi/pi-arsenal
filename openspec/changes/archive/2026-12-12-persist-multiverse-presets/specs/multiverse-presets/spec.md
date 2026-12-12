## MODIFIED Requirements

### Requirement: Preset switching interaction
Parent sessions SHALL allow preset selection through the modal's existing Vim navigation and confirmation. Successful confirmation SHALL activate and record the focused preset and close the modal without changing persona or agent availability; a named preset's parent model action applies on confirmation. Cancel SHALL leave selection unchanged. Child sessions SHALL show selection as disabled with no effect. Long lists SHALL remain navigable within the terminal.

#### Scenario: Parent selects a named preset
- **WHEN** a parent focuses smart and confirms
- **THEN** smart becomes active and is recorded, the modal closes, and the next modal opening marks smart active

#### Scenario: Failed confirmation records nothing
- **WHEN** a parent confirms a named preset whose parent model action fails
- **THEN** the previous selection remains active, no selection record is appended, and the user is notified

#### Scenario: Cancel picker
- **WHEN** a user moves focus to another preset and cancels
- **THEN** the previously active preset remains active and nothing is recorded

#### Scenario: Child attempts a switch
- **WHEN** a child session opens the Presets tab and confirms an option
- **THEN** switching is visibly disabled and no preset, child model, or selection record is changed

#### Scenario: Long picker
- **WHEN** presets and agent rows exceed the terminal viewport
- **THEN** users can navigate all preset choices, inspect their agent rows, and confirm the focused preset without overflowing the modal bounds

## REMOVED Requirements

### Requirement: Non-persistent preset selection
**Reason**: Selection is now recorded in the session and restored on reopen, so it is no longer configuration-initialized on every start.
**Migration**: See "Session-persistent preset selection". Sessions without a record keep initializing from configuration.

### Requirement: Explicit parent model action
**Reason**: Configured initial selection on a fresh parent session now applies the parent action once, so the action is no longer explicit-only.
**Migration**: See "Parent model action", which keeps explicit confirmation semantics and adds fresh-session application.

## ADDED Requirements

### Requirement: Session-persistent preset selection
A parent session's effective preset selection SHALL be recorded in the session and restored when the session is started, resumed, forked, switched to, or reloaded. A fresh parent session SHALL initialize from a valid `defaultPreset`, or the built-in default otherwise, and record that initial effective selection. Each successful explicit switch SHALL record the new selection. Selection SHALL NOT write configuration. Persona switches and conversation-branch navigation SHALL NOT change it.

#### Scenario: Configured initial preset
- **WHEN** a fresh parent session starts with `defaultPreset: "smart"` and a configured smart preset
- **THEN** smart is initially active and that selection is recorded in the session

#### Scenario: No configured initial preset
- **WHEN** a fresh parent session starts and defaultPreset is absent or does not name a configured preset
- **THEN** the built-in default is initially active and that baseline selection is recorded

#### Scenario: Reopening restores a manual switch
- **WHEN** a user successfully selects a different preset and later reopens, resumes, or reloads the session
- **THEN** the recorded selection is active rather than the one named by the current `defaultPreset`

#### Scenario: Recorded baseline differs from a named default
- **WHEN** a session recorded the built-in default and the configuration names or contains a preset called `default`, or has a `defaultPreset`
- **THEN** restoring activates the built-in default and not the configured preset

#### Scenario: Latest well-formed entry wins independent of branch
- **WHEN** a session contains several selection records on different conversation branches, including later malformed or unsupported-version records
- **THEN** the most recently appended well-formed supported record is restored regardless of the active branch

#### Scenario: Legacy session without a record
- **WHEN** an existing parent session has no selection record
- **THEN** selection initializes from current configuration, as it did before persistence, and nothing is recorded by that restoration

#### Scenario: Malformed record only
- **WHEN** the only selection records are malformed or of an unsupported version
- **THEN** they are ignored and selection initializes from current configuration

#### Scenario: Same-process session transition
- **WHEN** a user changes to a different parent session without restarting the process
- **THEN** the previous session's selection is not carried into the new session

#### Scenario: Persona or branch change
- **WHEN** a parent changes persona or navigates its conversation branch in the same live session
- **THEN** its selected preset remains unchanged

#### Scenario: Selected preset removed
- **WHEN** the recorded or in-memory selected preset is no longer present in current configuration
- **THEN** subsequent model resolution and the preset picker use the built-in default, and the session is not rewritten by that fallback

### Requirement: Parent model action
A named preset's supplied `megamind` fields SHALL be applied to the current host session as a parent model action, independently of persona, on explicit confirmation and once when a fresh parent session initializes from `defaultPreset`. Missing provider and model ID SHALL use their current parent values. Omitted reasoning SHALL retain the current level subject to host model limits. Both entry points SHALL share the same behavior and failure semantics.

#### Scenario: Switch the parent and children together
- **WHEN** a parent in either persona confirms a preset with megamind and fixer entries
- **THEN** the next parent turn uses the requested parent settings and subsequent fixer spawns use their existing child resolution with the selected preset

#### Scenario: Fresh session applies the configured parent action once
- **WHEN** a fresh parent session starts with a named defaultPreset containing megamind
- **THEN** the child lineup is selected, the parent model and reasoning are applied once, and the selection is recorded

#### Scenario: Fresh startup applies no action without parent fields
- **WHEN** a fresh parent session starts with the built-in default, an unknown defaultPreset, or a named preset with a missing or empty megamind entry
- **THEN** the host model and reasoning remain unchanged

#### Scenario: Existing sessions never auto-apply
- **WHEN** a session is resumed, forked, reloaded, or started from a Pi invocation that resumes an existing session, or already has a selection record or conversation content
- **THEN** the recorded or configured lineup initializes without changing the host model or reasoning

#### Scenario: Initial model metadata does not make a session existing
- **WHEN** a new session's only content is initial model or reasoning metadata and it has no selection record
- **THEN** it is treated as fresh and its configured parent action applies once

#### Scenario: Child sessions never auto-apply
- **WHEN** a child session starts, with or without a defaultPreset containing megamind
- **THEN** no parent action is applied and no selection record is created

#### Scenario: Reconfirmation reapplies
- **WHEN** a parent explicitly confirms the already active named preset
- **THEN** its parent action is applied again

#### Scenario: Manual model change is preserved
- **WHEN** a user changes the host model or reasoning manually after initialization
- **THEN** later reloads or reopenings do not reapply the preset's parent action

#### Scenario: No restoration
- **WHEN** the parent changes persona, confirms the built-in default, or confirms a preset with a missing or empty megamind entry
- **THEN** its parent model and reasoning remain unchanged

#### Scenario: Reasoning only
- **WHEN** the parent confirms a preset whose megamind entry supplies reasoning alone
- **THEN** only the parent thinking level changes, within the current model's supported levels

#### Scenario: Unavailable model on confirmation
- **WHEN** a manual confirmation requests a parent model that cannot be resolved or selected
- **THEN** the user is notified and the previous parent settings, active lineup, and recorded selection remain unchanged

#### Scenario: Unavailable model at fresh startup
- **WHEN** the fresh-session parent action cannot be resolved or selected
- **THEN** the user is notified, the host settings remain unchanged, the selected child lineup is retained, and the selection is still recorded so it is not retried on later starts

### Requirement: Preset selection record
Each recorded selection SHALL be a versioned, non-rendered session entry identifying either the built-in default or a named preset, and SHALL be stored by append order alongside the existing parent-persona record.

#### Scenario: Record is not shown to the user or model
- **WHEN** a selection is recorded
- **THEN** it does not appear as a conversation message or in the model's context

#### Scenario: Unsupported version
- **WHEN** a record declares a version this release does not support
- **THEN** it is ignored and earlier supported records remain eligible

### Requirement: Session context refresh
Each session start SHALL refresh the context used by Multiverse commands and the Pi Vim hotkey, and selection state SHALL belong to the current session only.

#### Scenario: Hotkey after a session change
- **WHEN** a user changes sessions in the same process and presses the Pi Vim hotkey
- **THEN** the modal opens against the new session's context and selection

#### Scenario: No leak into a fresh session
- **WHEN** a user selects a preset in one session and then starts a new session in the same process
- **THEN** the new session initializes independently from its own record or configuration
