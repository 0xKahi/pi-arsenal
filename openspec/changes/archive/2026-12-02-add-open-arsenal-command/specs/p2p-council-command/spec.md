# Spec Delta

## ADDED Requirements

### Requirement: Council modal Settings tab
The council modal SHALL have two tabs, the council list and `Settings`, and SHALL open on the council list. Tab and Shift+Tab SHALL switch tabs only while no text-focused view is shown. The `Settings` tab SHALL offer the feature settings actions specified by open-arsenal for `p2p_council` only, with the same persistence and reload notice, in the configured modal layout.

#### Scenario: Opening shows the council list
- **WHEN** the user runs `/p2p-council` or emits its Pi Vim key event
- **THEN** the modal opens on the council list with a `Settings` tab available

#### Scenario: Disabling from the Settings tab
- **WHEN** p2p council is enabled with no project override and the user chooses `Disable in this project` on the `Settings` tab of a trusted project
- **THEN** the project configuration sets `p2p_council.enabled` to `false`, any current council connection is kept for the current session, and the modal shows `reload for changes to take effect` in the warning color

#### Scenario: Settings tab is limited to p2p council
- **WHEN** the user opens the `Settings` tab
- **THEN** it shows settings actions for `p2p_council` only and no other pi-arsenal feature

#### Scenario: Tab is text while entering a name
- **WHEN** the create-name view is focused in insert mode and the user presses Tab
- **THEN** the modal stays on the council list tab and the create-name view stays open

#### Scenario: Overlay layout
- **WHEN** `p2p_council.layout` is `overlay` and the user switches to the `Settings` tab
- **THEN** the Settings tab is shown in the same overlay interaction
