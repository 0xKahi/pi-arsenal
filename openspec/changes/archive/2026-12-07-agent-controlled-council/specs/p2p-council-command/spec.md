# Spec Delta

## MODIFIED Requirements

### Requirement: /p2p-council opens the council modal

`/p2p-council` SHALL open a modal listing the connected council, available live councils, and `create new`. Interactive connection and disconnection SHALL happen through this modal. The interactive steps do not apply to the CLI auto-join path defined in `p2p-council-agent-management`. The modal SHALL also open on `PI_VIM_KEY_EVENT_ID`.

#### Scenario: Opening the modal while connected
- **WHEN** the user runs `/p2p-council` while connected to council "frontend"
- **THEN** the modal shows "frontend" marked as the current/connected council and lists other available councils and the `create new` entry

#### Scenario: Opening via vim key event
- **WHEN** the p2p-council Vim key event is emitted while the extension is enabled
- **THEN** the council modal opens exactly as it does for `/p2p-council`

#### Scenario: Legacy command is absent
- **WHEN** the p2p-council extension is enabled
- **THEN** `/p2p-council` is registered and `/p2p-hub` is not registered as an alias

#### Scenario: Stale councils excluded
- **WHEN** the modal opens and a registry entry fails liveness validation
- **THEN** that council is not shown in the available list

### Requirement: Council detail view via peek

Selecting a council SHALL open a `PresetsTab`-style selectable detail view showing `[Join]`/`[Leave]` and selectable `[member_name]` blocks with `model`, `harness`, `cwd`, `type`, and truncated `role` (or `"no role defined"`). Unjoined councils SHALL use peek; the connected council SHALL update live. Enter on `[Join]` pushes name and role steps, `[Leave]` disconnects immediately, and `[member_name]` pushes a full member detail view.

#### Scenario: Viewing an unjoined council
- **WHEN** the user selects an unjoined council whose host uses model ID `gpt-5.6-sol`
- **THEN** the detail view shows `[Join]` and each member block with `model`, `harness`, `cwd`, `type`, and `role` from a peek snapshot without triggering a join event

#### Scenario: Connecting from the detail view
- **WHEN** the user activates `[Join]` on an unjoined council and submits a valid member name and role (or empty role)
- **THEN** the session joins that council under the submitted name and role, disconnects any prior council first, and updates the detail view to show `[Leave]` and the live roster

#### Scenario: Cancelling the member-name step when connecting
- **WHEN** the user activates `[Join]` and presses Esc in normal mode at the member-name or role step
- **THEN** the step is popped back toward the council detail view in the same configured layout and the session does not join

#### Scenario: Live roster change while detail remains open
- **WHEN** the connected council's membership, member status, or member model changes while its detail view is open
- **THEN** the open detail view reflects the new live roster without requiring the user to close and reopen the modal

#### Scenario: Disconnecting from the detail view
- **WHEN** the user activates `[Leave]` on the currently connected council
- **THEN** the session leaves the council without a name or role step and the modal reflects the disconnected state

#### Scenario: Inspecting a member from the detail view
- **WHEN** the user navigates to `[member_name]` in the council detail view and presses Enter
- **THEN** a member detail view is pushed displaying the member's full unwrapped role, who added it (lineage), harness, variant, model, type, and cwd

### Requirement: Create-council view

The `create new` entry SHALL push a council-name view, then the member-name step, then the member-role editor step inside the configured modal layout. Submitting council name advances to member name without creating; submitting member name advances to role; submitting role (including empty) creates and hosts the council. Esc in normal mode pops one step at a time without creating.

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

### Requirement: Member-name step before registering

Every path in the council modal that registers the session with a council SHALL present a text-focused member-name step prefilled with the resolved default name (caret at end, ignoring prior deduplicated names), followed by the member-role editor step. Submitted name and role values SHALL apply only at runtime and SHALL NOT be written back to `<cwd>/.arsenal/p2p-role.yml`.

#### Scenario: Prefilled with the default name
- **WHEN** a session whose resolved default identity name is `fixer` reaches the member-name step and presses Enter
- **THEN** it advances to the member-role step carrying `fixer` as the chosen member name

#### Scenario: Typing appends to the prefill
- **WHEN** the input is prefilled with `fixer` and the user types `-ui`
- **THEN** the input contains `fixer-ui` and advances with `fixer-ui`

#### Scenario: Prefill ignores a previously assigned name
- **WHEN** a session whose default identity name is `fixer` was previously assigned `fixer-2`, then disconnects and reaches the member-name step again
- **THEN** the input is prefilled with `fixer`, not `fixer-2`

#### Scenario: Typing vim letters in the member-name field
- **WHEN** the user types `j`, `k`, `g`, or `q` while the member-name input is focused in insert mode
- **THEN** each character is appended to the name and no list navigation or dismissal occurs

#### Scenario: Custom name is not persisted
- **WHEN** the user registers under the custom name `fixer-ui` and the session later resolves its default identity name again
- **THEN** `<cwd>/.arsenal/p2p-role.yml` is unchanged and the resolved default name is still `fixer`

### Requirement: Council modal Settings tab

The council modal SHALL have three tabs: the council list, `Setup`, and `Settings`, and SHALL open on the council list. Tab and Shift+Tab SHALL switch tabs only while no text-focused view is shown. The `Settings` tab SHALL offer the feature settings actions specified by open-arsenal for `p2p_council` only, with the same persistence and reload notice, in the configured modal layout.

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

## ADDED Requirements

### Requirement: Member-role editor step

After submitting a valid member name in the create or join flow, the modal SHALL present a `mini-vim` editor view allowing the user to define or overwrite the session's role for that connection. The editor SHALL be prefilled with the default role from `<cwd>/.arsenal/p2p-role.yml` (if any) and SHALL accept an empty string.

#### Scenario: Prefilled from p2p-role.yml and editable
- **WHEN** `<cwd>/.arsenal/p2p-role.yml` defines a role and the user advances from member name to the role editor
- **THEN** the mini-vim editor opens prefilled with that role and registers the session with the edited text upon submit

#### Scenario: Empty role accepted
- **WHEN** the user clears the mini-vim role editor and submits
- **THEN** registration succeeds with an empty role and displays `"no role defined"` in the council detail view

### Requirement: Council modal Setup tab

The `Setup` tab SHALL display read-only agent-managed council configuration: whether `p2p_council` is enabled (naming the detected `rex` or `tmux` multiplexer) or `p2p_council: disabled (requires tmux or rex terminal)` when neither is detected, the allowed harnesses (`pi` plus any configured `externalHarnesses`), and the configured `pi` and `claude` variants.

#### Scenario: Setup tab inside rex or tmux
- **WHEN** the user switches to the `Setup` tab while running in `rex` with `claude` and variants configured
- **THEN** the tab shows `p2p_council` enabled for `rex`, lists `pi` and `claude` as allowed harnesses, and lists the configured Pi and Claude variants

#### Scenario: Setup tab outside tmux and rex
- **WHEN** the user switches to the `Setup` tab outside both `tmux` and `rex`
- **THEN** the tab shows `p2p_council: disabled (requires tmux or rex terminal)` alongside the configured harnesses and variants
