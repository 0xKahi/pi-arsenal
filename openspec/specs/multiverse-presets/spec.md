# multiverse-presets Specification

## Purpose

Defines convenient named model lineups for Multiverse subagents, including partial-field inheritance, non-persistent selection, and an inspectable preset picker.

## Requirements

### Requirement: Field-level preset inheritance
For each registered agent, supplied fields in the selected named preset SHALL override corresponding fields in `subagents.<agent>.model`. Omitted fields SHALL retain subagent configuration values; remaining missing values SHALL use existing parent-model and parent-reasoning fallback behavior. The built-in default SHALL contribute no overrides. Resolution SHALL NOT mutate source configuration.

#### Scenario: Partial override
- **WHEN** the fixer's subagent settings specify provider A, model X, and low reasoning and the active preset supplies only high reasoning
- **THEN** its effective configuration is provider A, model X, and high reasoning

#### Scenario: Agent absent from preset
- **WHEN** an active preset omits explorer
- **THEN** explorer uses its existing subagent model configuration and existing parent fallback

#### Scenario: Parent inheritance
- **WHEN** neither the preset nor the subagent settings supplies a model field
- **THEN** the existing parent-session fallback supplies that field at interaction time

#### Scenario: Switch back to default
- **WHEN** a user selects the built-in default after a named preset
- **THEN** all preset overrides are removed and original subagent settings remain unchanged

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

### Requirement: Preset picker
The Presets tab SHALL list a built-in `[default]` option first, then every configured preset, mark exactly the effective active selection with `(active)`, and initially focus it. Each preset SHALL list the agents enabled in `subagents` one per line as `<agent>: <modelId> <thinking meter> <level> (<provider>)` after inheritance, for example `explorer: model ▮▮▮▮▯▯ high (provider)`. An agent that preset disables SHALL instead be shown as `<agent>: disabled`. Previews SHALL show unresolved parent inheritance instead of inventing values and SHALL NOT claim authentication or availability.

#### Scenario: Sparse preset preview
- **WHEN** smart overrides only explorer and fixer retains its baseline settings
- **THEN** smart's preview shows both available agents with their respective effective model configurations

#### Scenario: Preview line format
- **WHEN** an agent's effective configuration is model `model`, reasoning `high`, provider `provider`
- **THEN** its preview line reads `explorer: model ▮▮▮▮▯▯ high (provider)` with the shared thinking meter styling

#### Scenario: Unresolved inheritance is not invented
- **WHEN** an agent's model or reasoning is inherited from a parent that the picker cannot resolve
- **THEN** the line states the inheritance and shows no fabricated model, meter fill, or provider

#### Scenario: No named presets
- **WHEN** presets is absent or empty
- **THEN** the tab still offers the active built-in default and its agent previews

#### Scenario: Named default collision
- **WHEN** configuration includes a preset named default
- **THEN** both the built-in default and the configured default are distinguishable and selecting either activates only that option

#### Scenario: No available agents
- **WHEN** the available agent roster is empty
- **THEN** preset options remain visible with a clear empty-roster message rather than fabricated agents

#### Scenario: Preview is not an availability probe
- **WHEN** a preset references an unavailable provider or model
- **THEN** the picker can display its configured values without authenticating, opening a child, or promising that the model will run

#### Scenario: Only visible rows are rendered
- **WHEN** the preset list exceeds the modal height or the terminal is resized or the theme changes
- **THEN** only the visible rows are laid out, and cached preview lines follow the new width and theme

#### Scenario: Preset-disabled agent row
- **WHEN** a preset disables visualizer, which `subagents` enables
- **THEN** that preset shows `visualizer: disabled` without model, meter, or provider, while other options show visualizer's effective model configuration

#### Scenario: Agent disabled in subagent settings
- **WHEN** `subagents` disables an agent
- **THEN** no option shows a row for it, whatever any preset sets

### Requirement: Preset switching interaction
Parent sessions SHALL allow preset selection through the modal's existing Vim navigation and confirmation. Successful confirmation SHALL activate and record the focused preset and close the modal without changing persona; agent availability SHALL follow the newly active preset; a named preset's parent model action applies on confirmation. Cancel SHALL leave selection unchanged. Child sessions SHALL show selection as disabled with no effect. Long lists SHALL remain navigable within the terminal.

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

#### Scenario: Switch to a preset that disables every agent
- **WHEN** a Megamind parent confirms a preset that disables every available agent
- **THEN** the switch succeeds and Megamind remains the active persona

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

### Requirement: Parent action preview
A named preset with parent fields SHALL display a separately labeled parent action preview, distinct from any child row. Inspection SHALL NOT change session state or claim that the model is available.

#### Scenario: Inspect without applying
- **WHEN** a user highlights a named preset containing megamind
- **THEN** the picker identifies which model and reasoning confirmation would request for the parent without applying them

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

### Requirement: Current named preset status
Enabled Multiverse SHALL show one `🧠 <preset-name>` footer item for the effective named preset in interactive parent sessions under either persona, regardless of prompt file availability. It SHALL preserve unrelated statuses and use Pi's layout between independently owned entries.

#### Scenario: Initial or restored selection
- **WHEN** a parent session starts with `codex-megamind` selected through configuration, CLI or session restoration
- **THEN** the footer shows `🧠 codex-megamind` before the first turn, even with Default persona and no matching file

#### Scenario: Confirmed switch
- **WHEN** a user confirms another named preset in the picker
- **THEN** the displayed name changes immediately without duplicating the item or altering other extensions' statuses

#### Scenario: Preview or persona change
- **WHEN** the user previews a different preset without confirming or toggles the parent persona
- **THEN** the displayed effective selection remains unchanged

#### Scenario: Clear stale status
- **WHEN** the selection becomes baseline, a removed preset falls back to baseline, Multiverse is disabled or the session switches to a child
- **THEN** the Multiverse preset item is absent and unrelated statuses are preserved

### Requirement: Pi Vim preset cycling key event
While Multiverse is enabled, the system SHALL register a `pi.vimKeys.event:pi-arsenal.multiverse.cycle_preset` event handler for interactive parent sessions. Emitting the event SHALL forward-cycle through the built-in baseline (`[default]`) followed by configured named presets in configuration order, wrapping around. A successful switch SHALL apply any target parent model action, activate and record the selection, refresh the preset status footer, and notify the user of the active preset.

#### Scenario: Forward-cycling through baseline and named presets
- **WHEN** an interactive parent session with presets `fast` and `smart` starts on the built-in baseline and emits `pi.vimKeys.event:pi-arsenal.multiverse.cycle_preset` three times
- **THEN** the active selection transitions baseline -> `fast` -> `smart` -> baseline, applying each target's parent model action, recording each switch, updating the `🧠 <preset-name>` footer (and clearing it on baseline), and showing a brief notification for each switch

#### Scenario: Cycling works under either parent persona
- **WHEN** an interactive parent session using the `default` persona emits `pi.vimKeys.event:pi-arsenal.multiverse.cycle_preset`
- **THEN** the preset advances normally without changing the parent persona or its persisted persona preference

#### Scenario: Parent model action failure preserves current preset
- **WHEN** cycling targets a named preset whose `megamind` parent model action fails to resolve or switch
- **THEN** the user is notified, the previous preset remains active, no selection record is appended, and cycling does not skip ahead to another preset

#### Scenario: No named presets configured
- **WHEN** an interactive parent session has no configured named presets and emits `pi.vimKeys.event:pi-arsenal.multiverse.cycle_preset`
- **THEN** the baseline remains active, no selection record is appended, and the user receives a brief notice that no named presets are configured

#### Scenario: Re-entrant key events while switching are ignored
- **WHEN** `pi.vimKeys.event:pi-arsenal.multiverse.cycle_preset` is emitted again while an earlier preset switch is still awaiting its parent model action
- **THEN** the concurrent event is ignored so switches cannot interleave or race

#### Scenario: Ineligible sessions do not cycle presets
- **WHEN** Multiverse is disabled, the active session is a child session, or the session is not in TUI mode
- **THEN** emitting `pi.vimKeys.event:pi-arsenal.multiverse.cycle_preset` performs no preset switch, parent model action, or selection record

#### Scenario: Session change updates cycling target
- **WHEN** a user switches to another parent session in the same process and emits `pi.vimKeys.event:pi-arsenal.multiverse.cycle_preset`
- **THEN** cycling reads and updates the new session's configuration, selection, and status rather than the previous session's

### Requirement: Preset subagent availability
In a parent session, a registered agent SHALL be available only when its `subagents` settings enable it and the effective preset does not disable it. `enabled: false` SHALL disable the named agent except for the reserved `megamind` key, where `enabled` SHALL be ignored. An omitted `enabled` or `enabled: true` SHALL leave the `subagents` result unchanged. The built-in default SHALL disable nothing.

#### Scenario: Preset turns off an agent
- **WHEN** visualizer is enabled in `subagents` and the active preset sets `enabled: false` for it
- **THEN** it is absent from Megamind's roster and a create task targeting it is rejected before dispatch

#### Scenario: Preset cannot enable an agent
- **WHEN** reviewer is disabled in `subagents` and the active preset sets `enabled: true` for it
- **THEN** reviewer remains unavailable

#### Scenario: Continue a child of a disabled agent
- **WHEN** a continue task names a child whose agent the active preset disables
- **THEN** that task fails with an error identifying the agent as disabled, and the child session is preserved

#### Scenario: Switching away restores the agent
- **WHEN** the user switches from a preset that disables visualizer to one that does not
- **THEN** the next Megamind turn lists visualizer, and later spawn calls can create or continue its children

#### Scenario: Selected preset removed
- **WHEN** the selected preset is no longer configured and selection falls back to the built-in default
- **THEN** agents it disabled are available again according to `subagents`

### Requirement: Preset availability does not reach child sessions
Child sessions SHALL determine whether their own agent is available from `subagents` settings alone, ignoring every preset, including `defaultPreset`.

#### Scenario: Default preset disables the child's agent
- **WHEN** `defaultPreset` disables fixer and a parent using a different preset spawns a fixer child
- **THEN** the child activates with fixer's prompt and declared tools

#### Scenario: Directly reopened child
- **WHEN** a user directly opens a persisted visualizer child and a configured preset disables visualizer
- **THEN** the child activates normally because `subagents` still enables visualizer
