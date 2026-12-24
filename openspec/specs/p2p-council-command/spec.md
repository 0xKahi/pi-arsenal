## Purpose

Defines the `/p2p-council` command and its modal interface: the sole user-facing surface for discovering, inspecting, creating, connecting to, and disconnecting from councils.

## Requirements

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

### Requirement: Configured modal presentation

The council list, its pushed detail views, and its create-name view SHALL use the configured p2p-council modal layout for their entire interaction. `inline` SHALL use inline framing and placement, while `overlay` SHALL use a centered bordered overlay; entering council creation SHALL NOT switch an overlay interaction to an inline native prompt.

#### Scenario: Inline presentation
- **WHEN** `p2p_council.layout` is `inline` and the user opens the council modal and selects `create new`
- **THEN** both the council list and create-name view remain in the inline custom modal

#### Scenario: Overlay presentation
- **WHEN** `p2p_council.layout` is `overlay` and the user opens the council modal and selects `create new`
- **THEN** both the council list and create-name view remain in the same overlay interaction

### Requirement: Visible council-list selection

The council list SHALL visually distinguish exactly the currently navigated option using an accent-colored `→` cursor and selected text. Non-selected options SHALL use non-selected indentation and styling, and a connected marker SHALL retain its connection-status styling independently of selection.

#### Scenario: Moving list selection
- **WHEN** the user moves from one council-list option to another
- **THEN** the accent cursor and selected text move to the newly selected option and the previous option returns to non-selected styling

#### Scenario: Cursor alignment
- **WHEN** a council or create option is selected
- **THEN** only that row shows `→` and all labels start in the same column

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

#### Scenario: Codex member details
- **WHEN** the user inspects a Codex member in a live or peek view
- **THEN** the view identifies its harness as codex and shows its selected variant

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

### Requirement: Member-role editor step

After submitting a valid member name in the create or join flow, the modal SHALL present a `mini-vim` editor view allowing the user to define or overwrite the session's role for that connection. The editor SHALL be prefilled with the default role from `<cwd>/.arsenal/p2p-role.yml` (if any) and SHALL accept an empty string.

#### Scenario: Prefilled from p2p-role.yml and editable
- **WHEN** `<cwd>/.arsenal/p2p-role.yml` defines a role and the user advances from member name to the role editor
- **THEN** the mini-vim editor opens prefilled with that role and registers the session with the edited text upon submit

#### Scenario: Empty role accepted
- **WHEN** the user clears the mini-vim role editor and submits
- **THEN** registration succeeds with an empty role and displays `"no role defined"` in the council detail view

### Requirement: Council modal Setup tab

The `Setup` tab SHALL display read-only agent-managed council configuration: whether `p2p_council` is enabled (naming the detected `rex` or `tmux` multiplexer) or `p2p_council: disabled (requires tmux or rex terminal)` when neither is detected, the allowed harnesses (`pi` plus any configured `externalHarnesses`), and the configured `pi`, `claude`, `gemini`, and `codex` variants. Pi rows SHALL show any configured `multiversePreset` separately from the variant name.

#### Scenario: Setup tab inside rex or tmux
- **WHEN** the user switches to the `Setup` tab while running in `rex` with `claude` and `gemini` and variants configured
- **THEN** the tab shows `p2p_council` enabled for `rex`, lists `pi`, `claude`, and `gemini` as allowed harnesses, and lists the configured Pi, Claude, and Gemini variants

#### Scenario: Setup tab outside tmux and rex
- **WHEN** the user switches to the `Setup` tab outside both `tmux` and `rex`
- **THEN** the tab shows `p2p_council: disabled (requires tmux or rex terminal)` alongside the configured harnesses and variants

#### Scenario: Explicit baseline differs from omission
- **WHEN** Setup lists Pi variants with a named selector, literal `default`, and no selector
- **THEN** the first two rows show their respective selector values and the third does not claim an explicit selection

#### Scenario: Codex variants
- **WHEN** Codex is enabled with named variants
- **THEN** Setup lists Codex, its default (showing any resolved `CODEX_HOME/config.toml` model and effort) and named variants with only their configured model and effort, matching Claude and Gemini

#### Scenario: Disabled Codex
- **WHEN** Codex is not allowed
- **THEN** Setup still displays configured Codex variants but excludes Codex from allowed harnesses

### Requirement: Connection-aware council ordering
The Councils tab SHALL place `create new` first when disconnected and retain the existing connected ordering when connected.

#### Scenario: Open disconnected
- **WHEN** the user opens the list while disconnected with live councils available
- **THEN** `create new` is first and initially selected, followed by the live councils in their existing relative order

#### Scenario: Connection changes
- **WHEN** the list is shown after joining or leaving
- **THEN** the connected list keeps the existing council order with create last, and the disconnected list puts create first

### Requirement: Content-sized member details
Member details SHALL fit the displayed content up to available height and keep actions visible while overflowing details scroll.

#### Scenario: Short details
- **WHEN** an inline member view has fewer lines than the available height
- **THEN** the view ends after its content, actions and frame without blank rows filling the terminal

#### Scenario: Long details
- **WHEN** a role wraps beyond the available height
- **THEN** the full details remain accessible by scrolling without scrolling the confirmation choices out of view

### Requirement: Member detail kick option
Connected member details SHALL offer a selectable `kick` below the metadata for eligible descendants and a dim, inert option for other non-self members when removal is unavailable. Self and peek views SHALL have no kick action.

#### Scenario: Eligible target
- **WHEN** the user presses Enter on an enabled kick option
- **THEN** the shared confirmation appears in the current modal layout without sending a kick

#### Scenario: Unavailable target
- **WHEN** the current Pi is absent from a connected peer's lineage or management is unavailable
- **THEN** the peer's disabled option cannot open confirmation

#### Scenario: Inspect self or another council
- **WHEN** the user views self or a member of a peeked council
- **THEN** no kick option appears

### Requirement: Shared kick confirmation
Both entry points SHALL display the target's name and member details followed by the `warning` question "Are you sure you want to kick this agent?" and choices `Confirm` then `Cancel`. The `→` cursor SHALL start on Confirm. Only explicit confirmation SHALL request removal.

#### Scenario: Cancel or dismiss
- **WHEN** the user selects Cancel with j/k or arrow keys and Enter, or presses q or Esc
- **THEN** no kick is sent and the confirmation closes, returning to the editor from the widget or member details from the modal

#### Scenario: Confirm once
- **WHEN** the user presses Enter on Confirm for a still eligible member, even repeatedly while pending
- **THEN** exactly one kick is requested for that member and success closes the widget dialog or returns to the updated council roster in the modal

#### Scenario: Stale target
- **WHEN** the council changes, the target leaves or is visibly replaced, or permission is lost before submission
- **THEN** confirmation cannot send a kick and the user is informed that the target is unavailable

#### Scenario: Host rejects kick
- **WHEN** removal fails
- **THEN** the user sees the error and the UI reflects actual membership rather than assuming success

### Requirement: Mouse editing in council text fields
In Pi's fullscreen mode, the council-name, member-name, and member-role fields SHALL support left-button gestures unless the user's pi-vim-keys config sets `mouse` to `false`: click places the cursor, drag selects text, double-click selects a word, and triple-click selects a logical line. This SHALL work in every configured modal layout. A gesture SHALL act on the text under the pointer, and mouse events outside the field SHALL NOT start a field gesture.

#### Scenario: Click places the cursor in a name field
- **WHEN** the member-name field contains `fixer` and the user clicks the `x`
- **THEN** the cursor moves to the `x` and the name is unchanged

#### Scenario: Triple-click selects the whole name
- **WHEN** the council-name field contains `my-council`, and the user triple-clicks it, presses `c`, and types `team-a`
- **THEN** the field contains `team-a`

#### Scenario: Drag selects role text
- **WHEN** the user drags across part of the text in the role editor
- **THEN** that text is selected in the editor

#### Scenario: Overlay layout
- **WHEN** the modal uses the overlay layout and the user clicks a character in a field
- **THEN** the cursor lands on that character

#### Scenario: Press outside the field
- **WHEN** the user clicks the heading, tab strip, or key hints while a text field is open
- **THEN** the field's cursor, selection, and text are unchanged

### Requirement: Council text fields ignore the mouse while busy
While a council text field is checking a name or connecting, mouse gestures SHALL NOT change its cursor, selection, or mode.

#### Scenario: Click while connecting
- **WHEN** the role step is connecting and the user clicks or drags in the role editor
- **THEN** the editor's cursor, selection, and mode are unchanged and the connection attempt continues

### Requirement: Stable role editor scroll position
When the member-role editor has more rows than fit in the modal, moving the cursor to a row that is already visible SHALL NOT scroll the visible rows. The row containing the cursor SHALL always be visible.

#### Scenario: Click in a scrolled role editor
- **WHEN** the role editor is scrolled so its first rows are hidden and the user clicks its topmost visible text row
- **THEN** the cursor lands on the clicked text and the same rows stay visible

### Requirement: Esc hint in council text fields
While a council text field that is not busy is in insert, visual, visual-line, or replace mode, the key hints SHALL describe Esc as switching to normal mode. In normal mode they SHALL describe it as going back.

#### Scenario: Esc after a mouse selection
- **WHEN** the user drags to select text in a council text field
- **THEN** the hint describes Esc as switching to normal mode, and pressing Esc clears the selection without popping the view
