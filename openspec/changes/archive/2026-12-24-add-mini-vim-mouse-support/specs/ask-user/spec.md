# Spec Delta

## ADDED Requirements

### Requirement: Mouse editing in answer and note editors
In Pi's fullscreen mode, answer and note editors SHALL support left-button gestures unless the user's pi-vim-keys config sets `mouse` to `false`: click places the cursor, drag selects text, double-click selects a word, and triple-click selects a logical line. A gesture SHALL act on the text under the pointer. Mouse events outside the editor's visible rows SHALL NOT start an editor gesture.

#### Scenario: Click places the cursor
- **WHEN** a note editor contains `use MySQL` and the user clicks the `M`
- **THEN** the cursor moves to the `M` and the text is unchanged

#### Scenario: Double-click selects a word for change
- **WHEN** an editor contains `use MySQL`, and the user double-clicks `MySQL`, presses `c`, and types `SQLite`
- **THEN** the editor contains `use SQLite`

#### Scenario: Triple-click selects a line
- **WHEN** an editor contains two lines and the user triple-clicks the second
- **THEN** the whole second line is selected and the first is not

#### Scenario: Drag continues outside the editor
- **WHEN** the user presses inside an editor and drags onto the question heading before releasing
- **THEN** the editor keeps the selection made by the drag and the form does not navigate

#### Scenario: Press outside the editor
- **WHEN** the user clicks the question heading, tab strip, or key hints while an editor is open
- **THEN** the editor's cursor, selection, and text are unchanged

#### Scenario: Mouse gestures disabled
- **WHEN** the user's pi-vim-keys config sets `mouse` to `false` and the user drags across editor text
- **THEN** the editor makes no Vim selection and Pi's own text selection applies

### Requirement: Stable editor scroll position
When an answer or note editor has more rows than fit in the form, moving the cursor to a row that is already visible SHALL NOT scroll the visible rows. The row containing the cursor SHALL always be visible.

#### Scenario: Click in a scrolled editor
- **WHEN** an editor is scrolled so its first rows are hidden and the user clicks its topmost visible text row
- **THEN** the cursor lands on the clicked text and the same rows stay visible

#### Scenario: Cursor moves out of view
- **WHEN** the user moves the cursor to a hidden row
- **THEN** the editor scrolls only far enough to show that row

### Requirement: Esc hint in selection modes
While an answer or note editor is in visual, visual-line, or replace mode, the key hints SHALL describe Esc as switching to normal mode, and Esc SHALL do so without closing the editor.

#### Scenario: Esc after a mouse selection
- **WHEN** the user drags to select text in an editor
- **THEN** the hint describes Esc as switching to normal mode, and pressing Esc clears the selection and leaves the editor open
