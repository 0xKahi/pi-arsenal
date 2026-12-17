## ADDED Requirements

### Requirement: Widget member kick controls

The widget SHALL show a trailing aligned `kick` label for each member except the current Pi when it fits. Eligible targets SHALL have underlined `warning` text. Other targets SHALL have dim, underlined, inactive text. Eligibility SHALL require available council management and the current member in the target's spawn lineage.

#### Scenario: Mixed permissions
- **WHEN** the roster includes self, a spawned descendant and a manually joined peer with management available
- **THEN** self has no action, the descendant has an enabled label and the manual peer has a disabled label

#### Scenario: Narrow widget
- **WHEN** the full action cannot fit alongside the priority roster fields
- **THEN** the widget omits the action column and its click targets rather than clipping labels or overflowing

### Requirement: Widget kick pointer interaction

A primary click on an enabled label SHALL open the shared inline kick confirmation for that member without initiating removal. Where hover events are available, the enabled label SHALL change to underlined `accent` on pointer motion over the label and return to `warning` immediately on observed movement off the label or after 750 ms without motion.

#### Scenario: Click without motion reporting
- **WHEN** the terminal reports a click on an enabled label but no hover events
- **THEN** the confirmation opens for the displayed member without requiring prior hover

#### Scenario: Pointer moves between rows
- **WHEN** the pointer moves from an enabled label to a disabled one with motion reporting
- **THEN** the enabled label returns to warning and the disabled label remains dim

#### Scenario: Inactive areas
- **WHEN** a click lands on a disabled label, elsewhere in the row or on a modal covering the widget
- **THEN** no widget confirmation opens and no kick is sent

#### Scenario: Layout changes
- **WHEN** roster order or terminal width changes
- **THEN** only the currently displayed enabled labels respond, each for its current member
