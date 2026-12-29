# Spec Delta

## MODIFIED Requirements

### Requirement: Multiverse modal Debug section and System Prompt tab
While Multiverse is enabled, the Multiverse modal SHALL include a `Debug` section alongside the `Multiverse` section, navigable via `ctrl+l` and `ctrl+h` (preserving Backspace `\x08`). The `Debug` section SHALL contain a `[System Prompt]` tab listing `Megamind` followed by each enabled registered subagent that the active preset does not disable.

#### Scenario: Switching to Debug section with ctrl+l and ctrl+h
- **WHEN** the user opens the Multiverse modal and presses `ctrl+l`
- **THEN** the active section switches to `Debug` and displays its `[System Prompt]` tab, and pressing `ctrl+h` switches back to `Multiverse`

#### Scenario: Debug System Prompt tab lists Megamind and enabled subagents
- **WHEN** the user views the `[System Prompt]` tab in the `Debug` section
- **THEN** the list shows `Megamind` and every enabled registered subagent, excluding invalid definitions and agents disabled in `subagents` or by the active preset
