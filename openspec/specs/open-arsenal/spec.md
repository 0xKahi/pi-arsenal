# open-arsenal Specification

## Purpose

Gives users one TUI place to see which pi-arsenal features are enabled and to enable or disable each one globally or per project, without hand-editing configuration files.

## Requirements

### Requirement: Arsenal entry points
The system SHALL always register a `/open-arsenal` command and a listener for the Pi Vim key event `pi.vimKeys.event:pi-arsenal.open_arsenal`, regardless of which features are enabled. Both SHALL open the same inline Arsenal modal. Outside TUI mode, the command SHALL notify the user that it requires the TUI and SHALL NOT open a modal.

#### Scenario: Opening with every feature disabled
- **WHEN** no pi-arsenal feature is enabled and a TUI user runs `/open-arsenal`
- **THEN** the Arsenal modal opens

#### Scenario: Opening via key event
- **WHEN** the `pi.vimKeys.event:pi-arsenal.open_arsenal` event is emitted in a TUI session
- **THEN** the same Arsenal modal opens as for `/open-arsenal`

#### Scenario: Non-TUI mode
- **WHEN** `/open-arsenal` is invoked outside TUI mode
- **THEN** the user is notified that the command requires the TUI and no modal opens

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

### Requirement: Open an active feature's own modal
Selecting `multiverse` or `p2p_council` while that feature is active in the current session SHALL close the Arsenal modal and then open that feature's existing modal on its default tab, the same as its own command. A feature is active in the current session when it was enabled at the latest session start.

#### Scenario: Active Multiverse
- **WHEN** Multiverse was enabled at session start and the user selects the `multiverse` row
- **THEN** the Arsenal modal closes and the Multiverse modal opens on its default tab

#### Scenario: Active p2p council
- **WHEN** p2p council was enabled at session start and the user selects the `p2p_council` row
- **THEN** the Arsenal modal closes and the council modal opens on its council list

#### Scenario: Disabled on disk but still active
- **WHEN** Multiverse was enabled at session start, has since been disabled in configuration without a reload, and the user selects the `multiverse` row
- **THEN** the Multiverse modal opens, because Multiverse is still active in the current session

### Requirement: Settings sub-modal for other features
Selecting `ask_user` or `tmux_popup`, or selecting `multiverse` or `p2p_council` while it is not active in the current session, SHALL open a settings sub-modal for that feature inside the Arsenal modal. Dismissing the sub-modal SHALL return to the feature list.

#### Scenario: Feature without its own modal
- **WHEN** the user selects the `ask_user` row
- **THEN** the settings sub-modal for `ask_user` opens

#### Scenario: Inactive Multiverse
- **WHEN** Multiverse was disabled at session start and the user selects the `multiverse` row
- **THEN** the settings sub-modal for `multiverse` opens instead of the Multiverse modal

#### Scenario: Enabled on disk but not yet active
- **WHEN** Multiverse was disabled at session start, has since been enabled in configuration without a reload, and the user selects the `multiverse` row
- **THEN** the settings sub-modal for `multiverse` opens

#### Scenario: Backing out of settings
- **WHEN** the settings sub-modal is open and the user dismisses it
- **THEN** the feature list is shown again with the Arsenal modal still open

### Requirement: Feature settings actions
Feature settings SHALL follow Pi's `/mcp` manager: offer only the opposite of the current state (`Enable` when disabled, `Disable` when enabled), and describe where each action is saved. Without a project override, `Enable`/`Disable` SHALL write the global file, and a trusted project SHALL also get `Enable in this project`/`Disable in this project`. An untrusted project SHALL get only the global action. The settings sub-modal and the feature Settings tabs SHALL use the same actions.

#### Scenario: Trusted project without an override
- **WHEN** the project is trusted, its configuration does not set `ask_user.enabled`, and `ask_user` is disabled
- **THEN** `Enable` (saved to the global config) and `Enable in this project` are offered, and no Disable or Reset action is offered

#### Scenario: Untrusted project
- **WHEN** the project is untrusted and `ask_user` is enabled globally
- **THEN** only `Disable` (saved to the global config) is offered

### Requirement: Settings actions with a project override
When a trusted project file sets a feature's `enabled`, its settings SHALL NOT offer the "in this project" actions. `Enable`/`Disable` SHALL write the project file, and `Reset project override` SHALL be offered.

#### Scenario: Override offers project toggle and reset
- **WHEN** the project is trusted and its configuration sets `ask_user.enabled: false`
- **THEN** only `Enable` (saved to the project config) and `Reset project override` are offered

### Requirement: Persisting settings actions
An action saved to the global config SHALL set the feature's `enabled` in `<agentDir>/extensions/pi-arsenal/config.json`. An action saved to the project config SHALL set it in `<cwd>/.pi/extensions/pi-arsenal/config.json`. Reset project override SHALL remove `enabled` from that feature's section in the project file. Writes SHALL create a missing file or directory and SHALL keep every other key and value in the file.

#### Scenario: Enabling globally into a new file
- **WHEN** no global configuration file exists, there is no project override, and the user chooses `Enable` for `tmux_popup`
- **THEN** the global file is created and sets `tmux_popup.enabled` to `true`

#### Scenario: Other content is kept
- **WHEN** the project file contains `$schema`, `p2p_council.layout`, and Multiverse subagent settings, and the user chooses `Disable in this project` for `p2p_council`
- **THEN** the file sets `p2p_council.enabled` to `false` and all other keys and values are unchanged

#### Scenario: Reset removes only the override
- **WHEN** the project file sets `multiverse.enabled: false` and other Multiverse settings, and the user chooses Reset project override for `multiverse`
- **THEN** `multiverse.enabled` is removed from the project file, the other Multiverse settings remain, and the row no longer shows `project override`

#### Scenario: Toggling with a project override writes the project file
- **WHEN** the project file sets `ask_user.enabled: false` and the user chooses `Enable` for `ask_user`
- **THEN** the project file sets `ask_user.enabled` to `true`, the global file is unchanged, and the row shows `enabled · <scope>, project override`

### Requirement: Unreadable configuration is not overwritten
If the target configuration file exists but is not valid JSON, or its top level is not an object, a settings action SHALL NOT change the file and SHALL show an error naming the file.

#### Scenario: Malformed project file
- **WHEN** the project file contains invalid JSON and the user chooses `Enable in this project`
- **THEN** the file is unchanged and an error naming the project configuration file is shown

### Requirement: Changes apply after reload
Settings actions SHALL NOT reload Pi and SHALL NOT change which features are active in the current session. After an action succeeds, the modal where it happened SHALL show `reload for changes to take effect` in the warning color at its bottom until that modal closes. A newly opened modal SHALL NOT show the notice until an action succeeds in it.

#### Scenario: Notice after a change
- **WHEN** the user chooses `Enable` for `tmux_popup` in the Arsenal modal
- **THEN** `tmux_popup` does not become available in the current session and the modal shows `reload for changes to take effect` in the warning color

#### Scenario: Notice does not carry over
- **WHEN** the user makes a change, closes the Arsenal modal, and opens it again
- **THEN** the reopened modal does not show the reload notice

#### Scenario: Change takes effect after reload
- **WHEN** the user enables `tmux_popup` globally and then reloads
- **THEN** `tmux_popup` is available in the new session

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
