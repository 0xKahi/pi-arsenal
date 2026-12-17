## MODIFIED Requirements

### Requirement: Visible council-list selection

The council list SHALL visually distinguish exactly the currently navigated option using an accent-colored `→` cursor and selected text. Non-selected options SHALL use non-selected indentation and styling, and a connected marker SHALL retain its connection-status styling independently of selection.

#### Scenario: Moving list selection
- **WHEN** the user moves from one council-list option to another
- **THEN** the accent cursor and selected text move to the newly selected option and the previous option returns to non-selected styling

#### Scenario: Cursor alignment
- **WHEN** a council or create option is selected
- **THEN** only that row shows `→` and all labels start in the same column

## ADDED Requirements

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
