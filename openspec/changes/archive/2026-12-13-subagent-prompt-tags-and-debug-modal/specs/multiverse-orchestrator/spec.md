# Spec Delta

## MODIFIED Requirements

### Requirement: Multiverse persona-switching modal
While Multiverse is enabled, the system SHALL register a `/multiverse` command and matching `PI_VIM_KEY_EVENT` that open the same TUI modal. The modal SHALL use Vim navigation and be organized into `Multiverse` and `Debug` sections navigated with `ctrl+l` and `ctrl+h`, opening on the `Multiverse` section. The `Multiverse` section SHALL contain `[Switch Agents]`, `[Presets]`, `[Child Sessions]`, and `[Settings]` tabs, opening on `[Switch Agents]`, and the `Debug` section SHALL contain the `[System Prompt]` tab specified by `multiverse-prompt-debug`. Modal tab labels in the tab strip SHALL be rendered in `[<tab_name>]` format. The child-sessions tab SHALL provide the child session list and transcript view specified by multiverse-child-session-view. The switch tab SHALL list Default and Megamind and initially select the active persona. Selecting Megamind SHALL append its prompt and activate the batch tool from the next turn. Selecting Default SHALL remove the contribution and deactivate the tool from the next turn. Each successful persona selection SHALL append the durable preference and update the displayed agent name. A running turn SHALL retain the persona with which it started. The Presets tab SHALL offer model lineup inspection and non-persistent selection as specified by multiverse-presets, independently of persona selection.

#### Scenario: Switching to Megamind
- **WHEN** a Default parent switches to Megamind
- **THEN** the following turn has both the appended prompt and active batch tool

#### Scenario: Switching to Default
- **WHEN** a Megamind parent switches to Default
- **THEN** the following turn has neither the Megamind contribution nor active batch tool

#### Scenario: Command and key event share the modal
- **WHEN** an enabled TUI user invokes `/multiverse` or emits its Pi Vim key event
- **THEN** the same modal opens on the `Multiverse` section's `[Switch Agents]` tab with Vim navigation and its `[Settings]` tab available

#### Scenario: Tab strip renders bracketed tab names
- **WHEN** the Multiverse modal renders its tab strip
- **THEN** each tab label is displayed as `[<tab_name>]` (for example `[Switch Agents]`, `[Presets]`, `[Child Sessions]`, `[Settings]`, `[System Prompt]`)

#### Scenario: Sections switch between Multiverse and Debug
- **WHEN** the user presses `ctrl+l` or `ctrl+h` in the Multiverse modal
- **THEN** the active section toggles between `Multiverse` and `Debug` while preserving per-section tab state

#### Scenario: Child sessions placeholder
- **WHEN** the user opens the Child Sessions tab
- **THEN** no coming-soon placeholder is shown; the modal lists the child sessions reachable on the active parent branch and lets the user open a child's transcript

#### Scenario: Preset switching is separate from persona switching
- **WHEN** a parent selects a preset through the Presets tab
- **THEN** its parent persona and persisted persona preference remain unchanged

#### Scenario: Disabled feature exposes no switch entry point
- **WHEN** Multiverse is disabled at session activation
- **THEN** neither its command nor its Pi Vim key-event handler is activated
