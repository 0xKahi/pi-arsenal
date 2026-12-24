# Spec Delta

## ADDED Requirements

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
