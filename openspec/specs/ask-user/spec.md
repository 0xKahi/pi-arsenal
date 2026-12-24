# ask-user Specification

## Purpose

Lets the model put consequential or ambiguous decisions to the user through a blocking, structured question form and receive answers with explicit per-question semantics (answered, skipped, deferred) it can act on predictably.

## Requirements

### Requirement: Tool input contract
The `ask_user` tool SHALL accept an optional `title` and a non-empty `questions` array. Each question SHALL have an `id`, a `prompt`, an optional `label`, and an optional `type` of `single`, `multi`, `preview`, or `text` defaulting to `single`. Choice questions SHALL have `options`, each with a `value`, a `label`, and optional `description`, `preview`, and `recommended` fields.

#### Scenario: Minimal single-choice question
- **WHEN** the model calls `ask_user` with one question that has an `id`, a `prompt`, and two options and omits `type`
- **THEN** the question is presented as a single-choice question

#### Scenario: Missing label
- **WHEN** a question omits `label`
- **THEN** the question is labeled `Q<n>` by its 1-based position in the form

### Requirement: Input validation
The tool SHALL reject a call without opening a form when question ids are blank or duplicated, a prompt is blank, a choice question has no options, option values are blank or duplicated within a question, a `text` question supplies options, or a `preview` question has an option without `preview` text. The model SHALL receive every issue with its field path.

#### Scenario: Duplicate question ids
- **WHEN** two questions share the id `db`
- **THEN** no form opens and the tool result lists an issue identifying the duplicated id

#### Scenario: Text question with options
- **WHEN** a question has `type: "text"` and a non-empty `options` array
- **THEN** no form opens and the tool result lists an issue for that question's options

#### Scenario: Multiple issues reported together
- **WHEN** a call has both a blank prompt and a preview option without preview text
- **THEN** the tool result lists both issues

### Requirement: Blocking form in the editor slot
In interactive TUI mode, the tool SHALL present the form in place of the input editor (not as an overlay), block the agent until the form completes, and report pi as blocked on user input while the form is shown.

#### Scenario: Form replaces the editor
- **WHEN** `ask_user` executes in interactive TUI mode with valid input
- **THEN** the form occupies the editor area and the tool call does not return until the user submits, elaborates, or cancels

#### Scenario: Blocked status reported
- **WHEN** the form is shown
- **THEN** pi reports a blocked-on-question program status until the form completes

### Requirement: Form layout
The form SHALL show the optional title, a tab per question plus a final Review tab, the active question's prompt and options, and context-sensitive key hints. Tabs SHALL indicate answered and deferred questions. Options SHALL show their 1-based number, label, description when present, and a marker when `recommended` is true.

#### Scenario: Recommended option marked
- **WHEN** an option has `recommended: true`
- **THEN** the option is visibly marked as recommended and is not preselected

#### Scenario: Deferred tab marker
- **WHEN** the user defers a question
- **THEN** that question's tab shows a deferred marker

### Requirement: Navigation keys
In the form's navigation view, Tab and Shift+Tab SHALL move to the next and previous tab with wrap-around, and Down/Up and `j`/`k` SHALL move to the next and previous option or Review action, following the shared Vim navigation scheme used by the other pi-arsenal modals.

#### Scenario: Next option with j
- **WHEN** the navigation view is active on a choice question and the user presses `j`
- **THEN** the highlight moves to the next option

#### Scenario: Tab wraps from Review
- **WHEN** the Review tab is active and the user presses Tab
- **THEN** the first question's tab becomes active

### Requirement: Single-choice selection
On a `single` or `preview` question, Enter or the option's digit SHALL select the highlighted or numbered option, replacing any prior selection, and advance to the next tab. Space SHALL select the highlighted option, or clear it if already selected, without advancing.

#### Scenario: Enter selects and advances
- **WHEN** the user highlights the second option of a single-choice question and presses Enter
- **THEN** that option is the question's only selection and the next tab becomes active

#### Scenario: Space clears selection
- **WHEN** the highlighted option is already selected and the user presses Space
- **THEN** the question has no selection and the tab does not change

### Requirement: Multi-choice selection
On a `multi` question, Space or an option's digit SHALL toggle that option without advancing, and Enter SHALL advance to the next tab without changing selections.

#### Scenario: Toggle two options
- **WHEN** the user presses `1` and then `3` on a multi-choice question
- **THEN** options 1 and 3 are both selected and the tab does not change

#### Scenario: Enter does not toggle
- **WHEN** the user presses Enter on a highlighted, unselected option of a multi-choice question
- **THEN** selections are unchanged and the next tab becomes active

### Requirement: Custom answer row
Every choice question SHALL end with a "Type your own" row. Activating it SHALL open an inline multiline editor. Enter SHALL save the text as a custom answer and select it (replacing other selections on single-choice questions and advancing; adding to selections on multi-choice questions). Saving empty text SHALL remove the custom answer.

#### Scenario: Custom answer on single-choice
- **WHEN** the user opens the custom row on a single-choice question, types `MySQL`, and presses Enter
- **THEN** `MySQL` is the question's only answer and the next tab becomes active

#### Scenario: Custom answer alongside options
- **WHEN** a multi-choice question has option 1 selected and the user saves a custom answer
- **THEN** both option 1 and the custom answer are selected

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

### Requirement: Notes
Shift+N SHALL open a note editor for the active question, and `n` SHALL open a note editor for the highlighted supplied option, whether or not it is selected. Enter SHALL save the note; saving empty text SHALL remove it. Notes SHALL NOT count as answers.

#### Scenario: Note on unselected option
- **WHEN** the user highlights an unselected option, presses `n`, types a note, and presses Enter
- **THEN** the note is stored for that option and the option remains unselected

#### Scenario: Option note on custom row
- **WHEN** the custom answer row is highlighted and the user presses `n`
- **THEN** no note editor opens

### Requirement: Defer question
Pressing `d` in the navigation view SHALL toggle the active question's deferred state. Deferring SHALL clear the question's selections and custom or text answer, retain its notes, and advance to the next tab. Answering a deferred question SHALL clear its deferred state.

#### Scenario: Defer clears selection
- **WHEN** a question has a selected option and the user presses `d`
- **THEN** the question is deferred with no selection, its notes are kept, and the next tab becomes active

#### Scenario: Undefer
- **WHEN** the user returns to a deferred question and presses `d`
- **THEN** the question is no longer deferred

### Requirement: Review tab
The Review tab SHALL summarize each question's answer, deferred state, skipped state, and notes, and offer Submit, Elaborate, and Cancel actions executed with Enter. Submission SHALL NOT require any question to be answered.

#### Scenario: Partial submit allowed
- **WHEN** one of two questions is unanswered and the user activates Submit
- **THEN** the form completes in submit mode

### Requirement: Cancellation
Esc or `q` in the navigation view, Ctrl+C, and the Review Cancel action SHALL cancel the form. When the form has answers or notes, Esc, `q`, and Ctrl+C SHALL require a second press, showing a notice after the first. Cancelling SHALL stop the agent's current run, and the result SHALL carry no answers.

#### Scenario: Clean cancel
- **WHEN** the form has no answers or notes and the user presses Esc in the navigation view
- **THEN** the form closes, the result is cancelled with no answers, and the agent run stops

#### Scenario: Dirty cancel needs confirmation
- **WHEN** the form has an answer and the user presses Esc in the navigation view once
- **THEN** the form remains open with a notice that pressing Esc again cancels

### Requirement: External abort
If the tool call is aborted while the form is shown, the form SHALL close and the tool SHALL return a cancelled result with no answers.

#### Scenario: Agent aborted during form
- **WHEN** the tool call's abort signal fires while the form is open
- **THEN** the form is removed and the result is cancelled

### Requirement: Question outcome statuses
On submit, each question SHALL have exactly one status: `answered` when it has a selection, custom answer, or text answer; `deferred` when deferred; otherwise `skipped`. In elaborate mode, questions with notes SHALL have status `needs_clarification` and other questions keep their submit status.

#### Scenario: Note-only question on submit
- **WHEN** a question has a note but no answer and is not deferred, and the user submits
- **THEN** its status is `skipped` and its note is included

#### Scenario: Elaborate marks noted questions
- **WHEN** a question has an option note and the user activates Elaborate
- **THEN** its status is `needs_clarification`

### Requirement: Structured result
The tool result details SHALL contain `cancelled`, `mode` (`submit` or `elaborate`), the optional `title`, each question's `id`, `label`, `prompt`, `type`, and `status`, and an `answers` map keyed by question id with selected `values` and `labels`, optional `customText`, optional `text`, optional `note`, and optional `optionNotes` keyed by option value.

#### Scenario: Answered single choice
- **WHEN** the user selects option `sqlite` labeled `SQLite` for question `db` and submits
- **THEN** `answers.db.values` is `["sqlite"]`, `answers.db.labels` is `["SQLite"]`, and the question's status is `answered`

#### Scenario: Unselected option notes dropped on submit
- **WHEN** a question has a note on an unselected option and the user submits
- **THEN** that option note is absent from the result

#### Scenario: Unselected option notes kept on elaborate
- **WHEN** a question has a note on an unselected option and the user activates Elaborate
- **THEN** that option note is present in the result

### Requirement: Skipped question semantics
When any question is skipped, the model-facing result text SHALL contain a single skipped section that states once that the user has no preference and instructs the model to choose sensibly, preferring a recommended option when one exists, and to state its choice; the section SHALL list each skipped question's label with its recommended option labels and notes.

#### Scenario: Skipped question instruction
- **WHEN** the user submits with question `logs` skipped
- **THEN** the result text marks `logs` as skipped with an instruction to choose, prefer the recommended option, and state the choice

### Requirement: Deferred question semantics
For deferred questions, the model-facing result text SHALL reproduce each question's prompt, option labels with values, and notes, and instruct the model not to assume an answer, to continue only work that does not depend on it, and to ask the deferred questions in chat at the end of its turn.

#### Scenario: Deferred question handed back
- **WHEN** the user submits with question `deploy` deferred and a note on it
- **THEN** the result text lists `deploy`'s prompt, options, and note under a deferred section with the end-of-turn instruction

### Requirement: Elaborate semantics
In elaborate mode, the result text SHALL list each note with its question and option context and instruct the model to answer the clarifications first and then re-ask only unresolved questions, preserving answered ones.

#### Scenario: Elaborate result
- **WHEN** the user adds a note to an option and activates Elaborate
- **THEN** the result text lists that note with its question and option and the clarify-then-re-ask instruction

### Requirement: Cancelled result semantics
A cancelled result's text SHALL state that the user cancelled and that cancellation is not approval of any option.

#### Scenario: Cancel is not approval
- **WHEN** the user cancels a confirmation-style question
- **THEN** the result text states the user cancelled and that nothing was approved

### Requirement: Non-interactive fallback
Outside interactive TUI mode, the tool SHALL NOT open a form and SHALL return a cancelled result whose text states that interactive input is unavailable and reproduces every question's prompt and option labels with values so the model can ask the user by hand.

#### Scenario: Print mode
- **WHEN** `ask_user` executes in print or RPC mode with valid input
- **THEN** no form opens and the result text lists all questions and options with a manual-ask instruction

### Requirement: Transcript rendering
The tool call SHALL render as the tool name with the question count and labels, without prompts or options. The result SHALL render one line per question showing answered labels, `skipped`, or `deferred`, or a single `Cancelled` line for cancelled results.

#### Scenario: Rendered result
- **WHEN** a result has `db` answered with `SQLite` and `deploy` deferred
- **THEN** the transcript shows a line for `db` with `SQLite` and a line for `deploy` marked deferred

### Requirement: Model guidance
The tool description and prompt guidelines SHALL concisely tell the model to use `ask_user` for consequential or ambiguous decisions the user should own, to batch related questions, and to mark a sensible option as recommended. Outcome handling (skipped, deferred, elaborate, cancelled, invalid input, non-interactive fallback) SHALL be conveyed by the tool result text rather than the prompt guidelines.

#### Scenario: Guidelines present
- **WHEN** the tool is active
- **THEN** its prompt guidelines describe when and how to ask and do not restate per-outcome instructions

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
