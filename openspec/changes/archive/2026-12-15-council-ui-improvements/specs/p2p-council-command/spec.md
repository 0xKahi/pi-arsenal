# Spec Delta

## MODIFIED Requirements

### Requirement: Create-council view

The `create new` entry SHALL push a council-name view, then the member-name step, then the member-role editor step inside the configured modal layout. A blank or whitespace-only submission SHALL generate a six-character lowercase hexadecimal name. Submitting a resolved council name advances to member name without creating; submitting member name advances to role; submitting role (including empty) creates and hosts the council. Esc in normal mode pops one step at a time without creating.

#### Scenario: Creating and connecting
- **WHEN** the user enters council name `my-council`, submits member name `fixer`, and submits role `coordinate frontend tasks` (or empty role)
- **THEN** `my-council` is created and the session becomes its host as `fixer` with that role

#### Scenario: Council name alone does not create the council
- **WHEN** the user submits the council name `my-council`
- **THEN** the member-name step is shown and no council has been created yet

#### Scenario: Typing vim letters in the name field
- **WHEN** the user types `j`, `k`, `g`, or `q` while the create view's name input is focused in insert mode
- **THEN** each character is appended to the name and no list navigation or dismissal occurs

#### Scenario: Cancelling creation
- **WHEN** the user presses Esc while the create-name view is focused in normal mode
- **THEN** the create view is popped, the existing council list is shown in the same configured layout, and no council is created

#### Scenario: Cancelling at the member-name step
- **WHEN** the user presses Esc while the member-name step of the create flow is focused in normal mode
- **THEN** the member-name step is popped, the council-name view is shown again with its entered value, and no council is created

#### Scenario: Cancelling at the role step returns to member name
- **WHEN** the user presses Esc in normal mode at the role step
- **THEN** the role step is popped back to the member-name step with its entered value preserved and no council is created

#### Scenario: Rejecting a duplicate name
- **WHEN** the user submits a name that matches a live registered council
- **THEN** the create view shows an error, the member-name step is not shown, and no council is created

#### Scenario: Automatic name
- **WHEN** the user opens creation and submits the blank field in insert or normal mode
- **THEN** the field has advertised automatic naming and the next heading shows the generated name such as `dae18a`
- **AND** submitting member name and role creates the council with that same name

#### Scenario: Back to generated name
- **WHEN** the user returns from member name after submitting only spaces
- **THEN** the resolved name remains editable and clearing it permits a fresh generation

#### Scenario: Generated conflict
- **WHEN** a generated candidate matches a live council
- **THEN** the modal automatically retries with a fresh candidate and advances only on a free name
- **AND** exhausting the bounded attempts shows an error on the council-name step without creating anything

### Requirement: Council modal Settings tab

The council modal SHALL have three tabs: the council list, `Setup`, and `Settings`, and SHALL open on the council list. The strip SHALL show `[Councils]`, `[Setup]` and `[Settings]` with standard tab spacing. Tab and Shift+Tab SHALL switch tabs only while no text-focused view is shown. The `Settings` tab SHALL offer the feature settings actions specified by open-arsenal for `p2p_council` only, with the same persistence and reload notice, in the configured modal layout.

#### Scenario: Opening shows the council list
- **WHEN** the user runs `/p2p-council` or emits its Pi Vim key event
- **THEN** the modal opens on the council list with `Setup` and `Settings` tabs available

#### Scenario: Disabling from the Settings tab
- **WHEN** p2p council is enabled with no project override and the user chooses `Disable in this project` on the `Settings` tab of a trusted project
- **THEN** the project configuration sets `p2p_council.enabled` to `false`, any current council connection is kept for the current session, and the modal shows `reload for changes to take effect` in the warning color

#### Scenario: Settings tab is limited to p2p council
- **WHEN** the user opens the `Settings` tab
- **THEN** it shows settings actions for `p2p_council` only and no other pi-arsenal feature

#### Scenario: Tab is text while entering a name
- **WHEN** a text-focused input or editor view is focused in insert mode and the user presses Tab
- **THEN** the modal stays on the council list tab and the text-focused view stays open

#### Scenario: Overlay layout
- **WHEN** `p2p_council.layout` is `overlay` and the user switches to the `Setup` or `Settings` tab
- **THEN** the tab is shown in the same overlay interaction

#### Scenario: Switching bracketed tabs
- **WHEN** the user switches tabs in inline or overlay layout
- **THEN** all three labels remain bracketed and active styling follows the selected tab
