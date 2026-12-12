## MODIFIED Requirements

### Requirement: Preset picker
The Presets tab SHALL list a built-in `[default]` option first, then every configured preset, mark exactly the effective active selection with `(active)`, and initially focus it. Each preset SHALL list available agents one per line as `<agent>: <modelId> <thinking meter> <level> (<provider>)` after inheritance, for example `explorer: model ▮▮▮▮▯▯ high (provider)`. Previews SHALL show unresolved parent inheritance instead of inventing values and SHALL NOT claim authentication or availability.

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
