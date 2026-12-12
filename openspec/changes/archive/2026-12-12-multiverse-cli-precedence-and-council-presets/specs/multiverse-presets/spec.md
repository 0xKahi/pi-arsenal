# Spec Delta

## MODIFIED Requirements

### Requirement: Session-persistent preset selection
A parent session's effective preset selection SHALL be recorded in the session and restored when the session is started, resumed, forked, switched to, or reloaded. Fresh parents SHALL record their initial selection: explicit CLI selector, else valid `defaultPreset`, else built-in default. Each successful explicit switch SHALL record the new selection. Selection SHALL NOT write configuration. Persona switches and conversation-branch navigation SHALL NOT change it.

#### Scenario: Configured initial preset
- **WHEN** a fresh parent session starts without a CLI preset and with `defaultPreset: "smart"` and a configured smart preset
- **THEN** smart is initially active and that selection is recorded in the session

#### Scenario: No configured initial preset
- **WHEN** a fresh parent session starts without a CLI preset and defaultPreset is absent or does not name a configured preset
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
A named preset's supplied `megamind` fields SHALL be applied to the current host session as a parent model action, independently of persona, on confirmation and once per fresh parent (CLI or configured preset). Missing provider and model ID SHALL use their current parent values. Omitted reasoning SHALL retain the current level subject to host model limits. Explicit `--model` SHALL suppress only the automatic action, including reasoning.

#### Scenario: Switch the parent and children together
- **WHEN** a parent in either persona confirms a preset with megamind and fixer entries
- **THEN** the next parent turn uses the requested parent settings and subsequent fixer spawns use their existing child resolution with the selected preset

#### Scenario: Fresh session applies the configured parent action once
- **WHEN** a fresh parent session starts without CLI overrides with a named defaultPreset containing megamind
- **THEN** the child lineup is selected, the parent model and reasoning are applied once, and the selection is recorded

#### Scenario: Fresh startup applies no action without parent fields
- **WHEN** a fresh parent session starts without a CLI preset with the built-in default, an unknown defaultPreset, or a named preset with a missing or empty megamind entry
- **THEN** the host model and reasoning remain unchanged

#### Scenario: Existing sessions never auto-apply
- **WHEN** a session is resumed, forked, reloaded, or started from a Pi invocation that resumes an existing session, or already has a selection record or conversation content
- **THEN** the recorded or configured lineup initializes without changing the host model or reasoning

#### Scenario: Initial model metadata does not make a session existing
- **WHEN** a new session's only content is initial model or reasoning metadata and it has no selection record or explicit CLI model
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

#### Scenario: Explicit model wins without losing the lineup
- **WHEN** Pi starts fresh with an explicit `--model` and a selected preset requests a different parent model or reasoning
- **THEN** Pi's provider, model and reasoning remain unchanged even with a model suffix or explicit thinking level, the child lineup is active and recorded once, and later manual confirmation can apply the parent action

#### Scenario: Scoped models are not an explicit model
- **WHEN** Pi starts fresh with only `--models` and an eligible configured parent action
- **THEN** the action runs normally

## ADDED Requirements

### Requirement: Process-lifetime preset selector
Multiverse SHALL accept the string flag `--multiversePreset`. Every fresh enabled parent in that process, including `/new`, SHALL resolve the selector against its own current configuration and honor explicit model precedence. Existing sessions, children and disabled Multiverse SHALL ignore the selector.

#### Scenario: Named selection across fresh sessions
- **WHEN** Pi starts with `--multiversePreset smart` without an explicit model and later creates a new session after a manual switch
- **THEN** each fresh parent independently selects and records smart rather than the configured default and applies smart's parent action once if present

#### Scenario: Council model survives a new session
- **WHEN** a process started with both flags creates another fresh parent
- **THEN** the requested lineup is selected again without changing Pi's parent model or thinking

#### Scenario: Explicit baseline
- **WHEN** the selector is `default` even with a configured preset named default
- **THEN** the built-in baseline is recorded with no overrides; configuration and the picker can still select the named default

#### Scenario: Invalid explicit name
- **WHEN** an explicit string is blank or not a configured own name other than the reserved baseline selector
- **THEN** Multiverse warns and records the baseline instead of applying defaultPreset

#### Scenario: Existing session takes precedence
- **WHEN** an existing session opens with a conflicting CLI selector
- **THEN** restoration follows the recorded selection or legacy configuration fallback without automatic parent changes or new selection records

#### Scenario: Disabled or child
- **WHEN** Pi receives a preset selector with Multiverse disabled or in a child session
- **THEN** the flag is recognized but causes no selection record or parent action
