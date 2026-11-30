## ADDED Requirements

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

## MODIFIED Requirements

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

### Requirement: Vim navigation

Outside a text-focused view, the modal SHALL support vim-style navigation (j/k and arrows for movement, Enter to confirm, Esc/q to dismiss or pop back a view) consistent with the vendored modal library's vim scheme. A text-focused view SHALL receive raw input before the Vim scheme, and only an Esc its input does not use SHALL pop the view. Dismissing from a pushed view SHALL return to the council list; dismissing from the council list SHALL close the modal.

#### Scenario: Navigating and backing out
- **WHEN** the user presses `j` twice on the council list, Enter to open a detail view, then Esc
- **THEN** selection moves down two entries, the detail view opens, and Esc returns to the council list with the modal still open

#### Scenario: Dismiss letter is text while entering a name
- **WHEN** the user presses `q` in the create-name view in insert mode
- **THEN** `q` is entered into the name rather than dismissing the view
