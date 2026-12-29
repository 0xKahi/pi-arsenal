# Spec Delta

## ADDED Requirements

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

## MODIFIED Requirements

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
