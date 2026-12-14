# Spec Delta

## MODIFIED Requirements

### Requirement: Feature list
The Arsenal modal SHALL list `multiverse`, `p2p_council`, `ask_user`, and `tmux_popup` in that order, in the same style as Pi's `/mcp` manager. Each row SHALL show a one-based `mdHeading` number and period, the feature name, then `<enabled|disabled> · <scope>`. Scope is `global` or `default`, followed by `, project override` when a trusted project file sets `enabled`. At open, state SHALL resolve from current settings in order: defaults, global, trusted project.

#### Scenario: Project override decides the state
- **WHEN** global configuration sets `multiverse.enabled: true` and a trusted project's configuration sets `multiverse.enabled: false`
- **THEN** the `multiverse` row shows `disabled · global, project override`

#### Scenario: Unset feature
- **WHEN** neither configuration file sets `tmux_popup.enabled`
- **THEN** the `tmux_popup` row shows `disabled · default`

#### Scenario: Untrusted project file is ignored
- **WHEN** the project is untrusted and its configuration sets `ask_user.enabled: true` with no global value
- **THEN** the `ask_user` row shows `disabled · default`

#### Scenario: File edited after session start
- **WHEN** a configuration file is changed after the session started and the user then opens the Arsenal modal
- **THEN** the rows reflect the file contents at the time the modal opens

#### Scenario: Moving selection
- **WHEN** the cursor moves from Multiverse to P2P Council
- **THEN** prefixes `1.` through `4.` stay in `mdHeading` on selected and unselected rows while the cursor and label highlight move and status columns remain aligned

### Requirement: Arsenal modal navigation
The Arsenal modal SHALL use the same Vim navigation as the other pi-arsenal modals: j/k and arrows to move, Enter to confirm, and Esc or q to go back. On the feature list alone, pressing 1 through 4 SHALL immediately activate the corresponding row exactly as Enter would, regardless of cursor position. Going back from the feature list SHALL close the modal.

#### Scenario: Moving and opening
- **WHEN** the user presses `j` twice and then Enter in the feature list
- **THEN** the `ask_user` row is selected and its settings sub-modal opens

#### Scenario: Closing
- **WHEN** the feature list is shown and the user presses Esc
- **THEN** the Arsenal modal closes

#### Scenario: Direct activation
- **WHEN** the cursor is on Multiverse and the user presses `2` with Council active
- **THEN** Arsenal closes and Council opens on Councils without an extra Enter

#### Scenario: Other shortcuts
- **WHEN** the user presses `1`, `3` or `4` on the list
- **THEN** the corresponding action is Multiverse, Ask User settings or Tmux Popup settings respectively, with Multiverse using settings if inactive

#### Scenario: Inactive Council
- **WHEN** Council is inactive in the session and the user presses `2`
- **THEN** Council settings open inside Arsenal and dismissing them returns to the feature list with Council selected

#### Scenario: No unintended activation
- **WHEN** the user presses an unmapped digit on the list or a digit inside settings
- **THEN** no feature shortcut fires
