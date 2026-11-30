## ADDED Requirements

### Requirement: Vim answer and note editors
Answer and note editors SHALL be Vim editors that open in insert mode and show their current mode. Esc in insert mode SHALL switch to normal mode and keep the editor open; Esc in normal mode SHALL close the editor and return to the navigation view with the draft retained. In normal mode, printable keys SHALL be Vim commands or ignored and SHALL NOT navigate or cancel the form. Enter SHALL save in insert and normal mode.

#### Scenario: Editor opens in insert mode
- **WHEN** the user activates the "Type your own" row or opens a note editor
- **THEN** the editor shows insert mode and the next printable key is typed as text

#### Scenario: Esc enters normal mode before closing
- **WHEN** a custom-answer editor is focused in insert mode with the draft `MySQL` and the user presses Esc
- **THEN** the editor remains open in normal mode with `MySQL` unchanged, and a second Esc closes the editor and returns to the navigation view with the draft retained

#### Scenario: Normal-mode keys do not navigate the form
- **WHEN** an editor is focused in normal mode and the user presses `j` or `q`
- **THEN** the key is handled as a Vim command or ignored, the option highlight does not move, and the form does not cancel

#### Scenario: Enter saves from normal mode
- **WHEN** the user types `pi-ask` into a text question, presses Esc, then presses Enter
- **THEN** the question is answered with `pi-ask` and the next tab becomes active

#### Scenario: Esc hint follows the mode
- **WHEN** an editor is focused
- **THEN** the key hints describe Esc as switching to normal mode while in insert mode, and as going back while in normal mode

## MODIFIED Requirements

### Requirement: Text questions
A `text` question SHALL present only a multiline editor, focused when the tab becomes active. Enter SHALL save the text and advance; Shift+Enter SHALL insert a newline. Esc from the editor's normal mode SHALL return to the navigation view without discarding the draft.

#### Scenario: Text answer submitted
- **WHEN** the user types `pi-ask` into a text question and presses Enter
- **THEN** the question is answered with `pi-ask` and the next tab becomes active

#### Scenario: Esc keeps draft
- **WHEN** the user types into a text question's editor and presses Esc twice
- **THEN** the first Esc switches the editor to normal mode, the second Esc makes the navigation view active, and the typed text is retained

### Requirement: Editor key precedence
While an answer or note editor is focused, all keys except Tab and Shift+Tab SHALL go to the editor. In insert mode, printable keys including `j`, `k`, `n`, `d`, and digits SHALL be typed as text. Esc SHALL close the editor and return to the navigation view only when the editor does not use it. Tab and Shift+Tab SHALL keep the draft and move to the next or previous tab.

#### Scenario: j in editor
- **WHEN** a custom-answer editor is focused in insert mode and the user presses `j`
- **THEN** `j` is typed into the editor and the option highlight does not move

#### Scenario: Tab leaves editor with draft
- **WHEN** a text question's editor contains a draft and the user presses Tab
- **THEN** the next tab becomes active and the draft is retained when the user returns
