## Purpose

Defines the `/p2p-council` command and its modal interface: the sole user-facing surface for discovering, inspecting, creating, connecting to, and disconnecting from councils.

## Requirements

### Requirement: /p2p-council opens the council modal

The system SHALL provide a `/p2p-council` command that opens a modal showing the currently connected council (if any) and the list of available councils from the registry, plus a `create new` entry. Council connection and disconnection SHALL be performed exclusively through this modal (no auto-connect at startup). The modal SHALL also open in response to the extension's vim key event (`PI_VIM_KEY_EVENT_ID`).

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

### Requirement: Configured modal presentation

The council list, its pushed detail views, and its create-name view SHALL use the configured p2p-council modal layout for their entire interaction. `inline` SHALL use inline framing and placement, while `overlay` SHALL use a centered bordered overlay; entering council creation SHALL NOT switch an overlay interaction to an inline native prompt.

#### Scenario: Inline presentation
- **WHEN** `p2p_council.layout` is `inline` and the user opens the council modal and selects `create new`
- **THEN** both the council list and create-name view remain in the inline custom modal

#### Scenario: Overlay presentation
- **WHEN** `p2p_council.layout` is `overlay` and the user opens the council modal and selects `create new`
- **THEN** both the council list and create-name view remain in the same overlay interaction

### Requirement: Visible council-list selection

The council list SHALL visually distinguish exactly the currently navigated option using an accent-colored cursor and selected text. Non-selected options SHALL use non-selected indentation and styling, and a connected marker SHALL retain its connection-status styling independently of selection.

#### Scenario: Moving list selection
- **WHEN** the user moves from one council-list option to another
- **THEN** the accent cursor and selected text move to the newly selected option and the previous option returns to non-selected styling

### Requirement: Council detail view via peek

Selecting a council in the list SHALL open a detail view showing the council's name, its actual host, and its actual clients — each with agent name, canonical model ID, context usage (progress bar with percentage), status, description, and cwd — along with connect and disconnect actions. For councils the session is not connected to, the roster SHALL be obtained via the peek operation without joining. For the currently connected council, the roster SHALL reflect live local state, classify the viewing session by its actual host/client role, and update while the view remains open. The connect action SHALL push the member-name step and join only after a valid name is submitted; the disconnect action SHALL take effect immediately without a member-name step.

#### Scenario: Viewing an unjoined council
- **WHEN** the user selects an unjoined council whose member uses model ID `gpt-5.6-sol`
- **THEN** the detail view shows that council's host and clients from a peek snapshot with `gpt-5.6-sol` as the member's model, and the council's members observe no join event

#### Scenario: Connecting from the detail view
- **WHEN** the user activates the connect action on a council while not connected to it and submits a valid member name
- **THEN** the session joins that council under the submitted name, any previous council connection is disconnected first, and the detail view immediately shows the established host and complete client roster with the joining session classified as a client

#### Scenario: Cancelling the member-name step when connecting
- **WHEN** the user activates the connect action and presses Esc at the member-name step
- **THEN** the step is popped, the council detail view is shown again in the same configured layout, and the session does not join

#### Scenario: Live roster change while detail remains open
- **WHEN** the connected council's membership, member status, or member model changes while its detail view is open
- **THEN** the open detail view reflects the new live roster, status, or canonical model ID without requiring the user to close and reopen the modal

#### Scenario: Disconnecting from the detail view
- **WHEN** the user activates the disconnect action on the currently connected council
- **THEN** the session leaves the council without a member-name step and the modal reflects the disconnected state

### Requirement: Create-council view

The `create new` entry SHALL push a text-focused view inside the current custom modal and configured layout that collects the council name, then push the member-name step to collect the creating session's own name. Pressing Enter with a valid, non-colliding council name SHALL advance to the member-name step rather than create the council; pressing Enter with a valid member name SHALL create the council and connect the session to it as host under that name. While either view's input is in insert mode, all printable characters, including Vim navigation and dismiss letters, SHALL be treated as text input. An Esc the input does not use SHALL pop one view at a time, returning from the member-name step to the council-name view and from the council-name view to the council list, without creating a council.

#### Scenario: Creating and connecting
- **WHEN** the user enters the name `my-council` in the create view, presses Enter, then submits the member name `fixer`
- **THEN** a council named `my-council` is created, the session becomes its host under the name `fixer`, and the modal reflects the connected state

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

#### Scenario: Rejecting a duplicate name
- **WHEN** the user submits a name that matches a live registered council
- **THEN** the create view shows an error, the member-name step is not shown, and no council is created

### Requirement: Member-name step before registering

Every path in the council modal that registers the session with a council SHALL first present a text-focused member-name step inside the current custom modal and configured layout. The step's input SHALL be prefilled with the session's resolved default identity name and the caret SHALL be positioned at the end of the prefilled text so typing appends rather than prepends. The prefill SHALL always be the resolved default name and SHALL NOT be derived from a name previously assigned by a council, so deduplication suffixes cannot accumulate across successive connections. Pressing Enter with a valid name SHALL register the session under that name and continue the originating action; an Esc the input does not use SHALL pop the step back to the view that pushed it without connecting. While the step's input is in insert mode, all printable characters, including Vim navigation and dismiss letters, SHALL be treated as text input. The submitted name SHALL apply only to the session at runtime and SHALL NOT be written back to `<cwd>/.arsenal/p2p-role.yml`.

#### Scenario: Prefilled with the default name
- **WHEN** a session whose resolved default identity name is `fixer` reaches the member-name step
- **THEN** the input already contains `fixer` in insert mode, the caret sits after the final character, and pressing Enter without editing registers the session as `fixer`

#### Scenario: Typing appends to the prefill
- **WHEN** the input is prefilled with `fixer` and the user types `-ui`
- **THEN** the input contains `fixer-ui` and registration uses `fixer-ui`

#### Scenario: Prefill ignores a previously assigned name
- **WHEN** a session whose default identity name is `fixer` was previously assigned the deduplicated name `fixer-2` on an earlier connection, then disconnects and reaches the member-name step again
- **THEN** the input is prefilled with `fixer`, not `fixer-2`

#### Scenario: Typing vim letters in the member-name field
- **WHEN** the user types `j`, `k`, `g`, or `q` while the member-name input is focused in insert mode
- **THEN** each character is appended to the name and no list navigation or dismissal occurs

#### Scenario: Custom name is not persisted
- **WHEN** the user registers under the custom name `fixer-ui` and the session later resolves its default identity name again
- **THEN** `<cwd>/.arsenal/p2p-role.yml` is unchanged and the resolved default name is still `fixer`

### Requirement: Member-name validation

The member-name step SHALL accept only a single whitespace-free token of at least one character. Submitting an empty name, or a name containing any whitespace character, SHALL show an error in the step and SHALL NOT register the session or advance the flow. The step SHALL NOT check the submitted name against the council's existing members; collisions are resolved by the council's existing name deduplication after registration.

#### Scenario: Rejecting an empty name
- **WHEN** the user clears the input and presses Enter
- **THEN** the step shows an error, the session does not connect, and the step remains focused

#### Scenario: Rejecting a name containing whitespace
- **WHEN** the user submits `fix er`
- **THEN** the step shows an error, the session does not connect, and the step remains focused

#### Scenario: Colliding name is accepted and deduplicated
- **WHEN** the user submits `fixer` to a council that already has a member named `fixer`
- **THEN** the step accepts the name without warning, the session connects, and the council assigns it a deduplicated name such as `fixer-2`

### Requirement: Vim name inputs
The council-name and member-name inputs SHALL be Vim inputs that open in insert mode and show their current mode. Esc in insert mode SHALL switch to normal mode without popping the view; Esc in normal mode SHALL pop the view. In normal mode, printable keys SHALL be Vim commands or ignored and SHALL NOT navigate or dismiss the modal. Enter SHALL submit in insert and normal mode.

#### Scenario: First Esc leaves insert mode
- **WHEN** the create view's name input contains `my-council` in insert mode and the user presses Esc
- **THEN** the input switches to normal mode, the create view stays open, and the name is unchanged

#### Scenario: Esc pops the member-name step only from normal mode
- **WHEN** the member-name input is focused in insert mode and the user presses Esc twice
- **THEN** the first Esc switches the input to normal mode with the name unchanged, and the second Esc pops the step back to the view that pushed it without connecting

#### Scenario: Submitting from normal mode
- **WHEN** the create view's name input contains `my-council`, the user presses Esc to enter normal mode, then presses Enter
- **THEN** the member-name step is shown

#### Scenario: Unused normal-mode key does not dismiss
- **WHEN** the user presses `q` in the create-name view in normal mode
- **THEN** the view stays open, the name is unchanged, and the modal does not close

### Requirement: Vim navigation

Outside a text-focused view, the modal SHALL support vim-style navigation (j/k and arrows for movement, Enter to confirm, Esc/q to dismiss or pop back a view) consistent with the vendored modal library's vim scheme. A text-focused view SHALL receive raw input before the Vim scheme, and only an Esc its input does not use SHALL pop the view. Dismissing from a pushed view SHALL return to the council list; dismissing from the council list SHALL close the modal.

#### Scenario: Navigating and backing out
- **WHEN** the user presses `j` twice on the council list, Enter to open a detail view, then Esc
- **THEN** selection moves down two entries, the detail view opens, and Esc returns to the council list with the modal still open

#### Scenario: Dismiss letter is text while entering a name
- **WHEN** the user presses `q` in the create-name view in insert mode
- **THEN** `q` is entered into the name rather than dismissing the view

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
