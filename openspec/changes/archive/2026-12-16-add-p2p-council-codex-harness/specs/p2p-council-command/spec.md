# Spec Delta

## MODIFIED Requirements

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
