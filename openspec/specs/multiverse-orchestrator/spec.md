# multiverse-orchestrator Specification

## Purpose

Defines the Megamind parent persona, its dynamic appended prompt, durable switching between parent personas, and the separation between parent and child session roles.

## Requirements

### Requirement: Megamind parent persona
The system SHALL provide `megamind` as an orchestration-focused parent persona and `default` as the unmodified host persona. Megamind SHALL be selectable only while Multiverse is enabled in a parent session.

#### Scenario: Megamind selected
- **WHEN** an eligible parent session selects Megamind
- **THEN** its next turn receives the orchestration prompt and the batch tool is active

#### Scenario: Default selected
- **WHEN** an eligible parent session selects Default
- **THEN** its next turn receives no Megamind contribution and the batch tool is inactive

### Requirement: Megamind prompt reflects the live roster
The Megamind contribution SHALL be assembled before each applicable run from the enabled in-memory roster, less any agents the active preset disables, without reloading definitions, and SHALL NOT advertise disabled or invalid targets. It SHALL state the effective concurrency and real per-batch task limit accurately and use parent-facing names and metadata, not child prompt bodies or generated tool lists.

#### Scenario: Roster changes
- **WHEN** the enabled valid roster differs between sessions
- **THEN** each Megamind prompt describes only its own live roster

#### Scenario: No usable subagent
- **WHEN** no subagent definition is valid and enabled in `subagents`, regardless of the active preset
- **THEN** Megamind falls back to Default, the batch tool remains inactive, and the user is informed

#### Scenario: Unknown names do not exclude
- **WHEN** an agent lists tool or skill names that are unknown
- **THEN** the agent is still advertised

#### Scenario: Real limits stated
- **WHEN** concurrency is 3 and the batch limit is 10 tasks
- **THEN** the prompt states both numbers

#### Scenario: Current prompt configuration
- **WHEN** the configuration provider reports a different concurrency value before a Megamind turn
- **THEN** the prompt reflects that value while its unchanged static text is reused rather than rebuilt

#### Scenario: Identical prompt output
- **WHEN** the same effective roster and limits are used for repeated turns
- **THEN** the produced prompt text is identical each time

#### Scenario: Preset switch changes the roster
- **WHEN** the user switches to a preset that disables visualizer between Megamind turns
- **THEN** the next turn's prompt omits visualizer and still describes the other available agents

### Requirement: Resolved activation is reused
Before each agent run, Multiverse SHALL build/apply prompt policy using the resolved registry and current configuration, without reapplying active tools or repeating availability diagnostics. Persona selection SHALL update active state and tools directly without pending-persona or settled-event state; the next run SHALL consume that state.

#### Scenario: Repeated turns reuse activation
- **WHEN** a Megamind parent processes multiple prompts without reactivation
- **THEN** each receives a newly built contribution from the same in-memory roster without repeated availability warnings or Multiverse tool-set mutations

#### Scenario: Current prompt configuration
- **WHEN** the configuration provider reports a different concurrency value before a Megamind turn
- **THEN** the prompt reflects that value without requiring a cloned configuration or cached prompt

### Requirement: Parent prompt is appended
Megamind content SHALL be appended to the host's current parent system prompt rather than replacing it. It SHALL preserve host, user, project, and other-extension prompt contributions and SHALL appear exactly once per applicable turn.

#### Scenario: Host prompt survives
- **WHEN** Megamind runs with existing host and extension prompt content
- **THEN** that content remains and Megamind content is appended

#### Scenario: No accumulation
- **WHEN** several consecutive turns run as Megamind
- **THEN** each turn contains one Megamind contribution

### Requirement: Parent-agent selection is durable and append-only
Each explicit parent-agent switch SHALL append an `arsenal-parent-agent` custom entry naming `default` or `megamind`. On a parent session start or reload, the system SHALL restore the last physically recorded syntactically valid selection in the session file, irrespective of the active conversation branch. When no selection entry exists, the configured `defaultAgent` SHALL apply. When `subagents` leaves enabled Multiverse with no available subagent, the runtime SHALL fall back to Default and notify the user without rewriting the recorded preference. When Multiverse is disabled, activation SHALL use Default without restoring preferences, issuing roster diagnostics, rewriting saved entries, or registering the Multiverse command and key-event entry points.

#### Scenario: Switch to Megamind persists
- **WHEN** the user switches a parent session to Megamind and later reopens it
- **THEN** Megamind is restored from the latest parent-agent entry

#### Scenario: Later switch wins
- **WHEN** a session contains several parent-agent entries
- **THEN** the last physically recorded valid entry determines the current parent persona

#### Scenario: No recorded selection
- **WHEN** a parent session contains no parent-agent entry
- **THEN** the configured default parent persona is used when eligible, otherwise Default is used with a notice

#### Scenario: Recorded Megamind currently unavailable
- **WHEN** the latest recorded selection is Megamind but `subagents` leaves no valid subagent available in enabled Multiverse, regardless of the active preset
- **THEN** the runtime uses Default, preserves the recorded preference for a future eligible reopen, and informs the user

#### Scenario: Disabled preference remains stored
- **WHEN** Multiverse is disabled in a session with a recorded Megamind preference
- **THEN** it uses Default without restoring or rewriting that preference and without issuing a roster warning

### Requirement: Multiverse persona-switching modal
While Multiverse is enabled, the system SHALL register a `/multiverse` command and matching `PI_VIM_KEY_EVENT` that open the same TUI modal. The modal SHALL use Vim navigation and be organized into `Multiverse` and `Debug` sections navigated with `ctrl+l` and `ctrl+h`, opening on the `Multiverse` section. The `Multiverse` section SHALL contain `[Switch Agents]`, `[Presets]`, `[Child Sessions]`, and `[Settings]` tabs, opening on `[Switch Agents]`, and the `Debug` section SHALL contain the `[System Prompt]` tab specified by `multiverse-prompt-debug`. Modal tab labels in the tab strip SHALL be rendered in `[<tab_name>]` format. The child-sessions tab SHALL provide the child session list and transcript view specified by multiverse-child-session-view. The switch tab SHALL list Default and Megamind and initially select the active persona. Selecting Megamind SHALL append its prompt and activate the batch tool from the next turn. Selecting Default SHALL remove the contribution and deactivate the tool from the next turn. Each successful persona selection SHALL append the durable preference and update the displayed agent name. A running turn SHALL retain the persona with which it started. The Presets tab SHALL offer model lineup inspection and non-persistent selection as specified by multiverse-presets, independently of persona selection.

#### Scenario: Switching to Megamind
- **WHEN** a Default parent switches to Megamind
- **THEN** the following turn has both the appended prompt and active batch tool

#### Scenario: Switching to Default
- **WHEN** a Megamind parent switches to Default
- **THEN** the following turn has neither the Megamind contribution nor active batch tool

#### Scenario: Command and key event share the modal
- **WHEN** an enabled TUI user invokes `/multiverse` or emits its Pi Vim key event
- **THEN** the same modal opens on the `Multiverse` section's `[Switch Agents]` tab with Vim navigation and its `[Settings]` tab available

#### Scenario: Tab strip renders bracketed tab names
- **WHEN** the Multiverse modal renders its tab strip
- **THEN** each tab label is displayed as `[<tab_name>]` (for example `[Switch Agents]`, `[Presets]`, `[Child Sessions]`, `[Settings]`, `[System Prompt]`)

#### Scenario: Sections switch between Multiverse and Debug
- **WHEN** the user presses `ctrl+l` or `ctrl+h` in the Multiverse modal
- **THEN** the active section toggles between `Multiverse` and `Debug` while preserving per-section tab state

#### Scenario: Child sessions placeholder
- **WHEN** the user opens the Child Sessions tab
- **THEN** no coming-soon placeholder is shown; the modal lists the child sessions reachable on the active parent branch and lets the user open a child's transcript

#### Scenario: Preset switching is separate from persona switching
- **WHEN** a parent selects a preset through the Presets tab
- **THEN** its parent persona and persisted persona preference remain unchanged

#### Scenario: Disabled feature exposes no switch entry point
- **WHEN** Multiverse is disabled at session activation
- **THEN** neither its command nor its Pi Vim key-event handler is activated

### Requirement: Child identity overrides parent selection
While Multiverse is enabled, a session containing a valid `arsenal-subagent` identity SHALL be treated exclusively as a child. Parent-agent entries SHALL be ignored there, parent-agent switching SHALL be rejected, Megamind SHALL not be injected, and the batch tool SHALL remain inactive.

#### Scenario: Parent switch attempted in a child
- **WHEN** Multiverse is enabled and the user attempts to select Default or Megamind while a child session is open
- **THEN** both options are visibly disabled, confirmation has no effect, and the child role remains active

#### Scenario: Child contains historical parent entry
- **WHEN** Multiverse is enabled and a child session contains a parent-agent entry
- **THEN** its child identity remains authoritative and the parent entry has no effect

### Requirement: Multiverse modal Settings tab
The Multiverse modal's `[Settings]` tab SHALL offer the feature settings actions specified by open-arsenal for `multiverse` only, with the same persistence and reload notice. Using it SHALL NOT change whether Multiverse is active in the current session.

#### Scenario: Disabling from the Settings tab
- **WHEN** Multiverse is enabled with no project override and the user chooses `Disable` on the `[Settings]` tab
- **THEN** global configuration sets `multiverse.enabled` to `false`, Multiverse stays active in the current session, and the modal shows `reload for changes to take effect` in the warning color

#### Scenario: Settings tab is limited to Multiverse
- **WHEN** the user opens the `[Settings]` tab
- **THEN** it shows settings actions for `multiverse` only and no other pi-arsenal feature

### Requirement: Megamind prompt describes skill grants
The Megamind contribution and the batch tool guidance SHALL describe the per-task `skills` field as the way to give a subagent a skill it does not declare, using skill names from the parent's available skills. They SHALL NOT instruct the orchestrator to pass skill file paths in task text for that purpose.

#### Scenario: Prompt points to the skills field
- **WHEN** Megamind's prompt is assembled
- **THEN** it explains that skills missing from an agent's declared skills can be granted by name through a task's `skills` field

#### Scenario: Path-in-prompt guidance is gone
- **WHEN** Megamind's prompt is assembled
- **THEN** it does not instruct passing a skill's path in task text

### Requirement: Static Megamind prompt text is reused
Prompt text independent of the roster and limits SHALL be built once and reused, while roster and limit sections reflect current state each turn.

#### Scenario: Static text reused
- **WHEN** repeated turns use the same roster and limits
- **THEN** the produced prompt is identical and static text is not rebuilt

### Requirement: Preset prompt discovery
Multiverse SHALL discover optional Markdown files directly under `extensions/pi-arsenal/system-prompts/` in the global Pi agent directory and in a trusted project's `.pi/` directory at activation. It SHALL match the exact filename stem to a configured preset name. A matching trusted project file SHALL shadow the global file even if disabled or invalid.

#### Scenario: Project override disables a global prompt
- **WHEN** a trusted project disables `codex-megamind.md` and the global copy is enabled
- **THEN** neither body contributes instructions

#### Scenario: Untrusted project
- **WHEN** a project is untrusted
- **THEN** its prompt directory is not read and eligible global prompts remain available

#### Scenario: No match
- **WHEN** a directory is absent or the only filename differs in case from the preset
- **THEN** there is no contribution from that source and no missing-match warning

#### Scenario: Reload after editing
- **WHEN** a user changes an enabled file and reloads the extension
- **THEN** the next eligible run uses the new contents rather than the cached copy

### Requirement: Strict preset prompt format
Each file SHALL have YAML frontmatter containing only required `section` (string matching `^[a-z][a-z0-9_-]*$`) and `enabled` (boolean). Disabled files SHALL contribute nothing. Enabled files SHALL have a nonblank Markdown body. Unreadable or invalid inputs SHALL be skipped with a warning once per source and reason per activation, without interrupting other prompts or runs.

#### Scenario: Invalid declaration
- **WHEN** a matching file has a missing field, extra field, quoted boolean, invalid section name or empty enabled body
- **THEN** the user receives a diagnostic identifying the file and reason and Megamind still runs

#### Scenario: Toggle off
- **WHEN** valid frontmatter declares `enabled: false`
- **THEN** the body is ignored even if empty

### Requirement: Additive Megamind preset instructions
Only enabled Multiverse parent runs using Megamind and a named preset SHALL include the matching enabled body exactly once in the declared unused custom section. Multiverse SHALL preserve the built-in role and other sections, skipping reserved or occupied targets with a warning once per file and reason per activation.

#### Scenario: Matching preset
- **WHEN** consecutive Megamind runs select `codex-megamind` with an enabled `codex-megamind.md` targeting `orchestrator_role_hint`
- **THEN** each effective prompt includes one such section containing only the body alongside the built-in role

#### Scenario: Protected target
- **WHEN** the target names a Pi core section, `orchestrator_role` or a section already supplied by another extension
- **THEN** its content remains unchanged and the preset contribution is skipped with a warning

#### Scenario: Selection changes
- **WHEN** the parent changes presets or returns to the built-in baseline
- **THEN** the next run contains only the newly applicable contribution, if any, and baseline never matches `default.md`

#### Scenario: Ineligible run
- **WHEN** the persona switches to Default, Multiverse is disabled or a child runs
- **THEN** no preset prompt is included, even if a prior parent turn included one

### Requirement: Megamind prompt enforces a delegation gate
The built-in Megamind prompt SHALL include an authoritative `<delegation_gate>` requiring delegation to provide a material advantage over direct execution, stating that independence alone does not justify parallel delegation, requiring each additional agent to provide a material benefit, keeping tightly coupled work (including implementation and its tests) in one lane unless independent validation adds material value, and prioritizing efficiency over maximal parallelism.

#### Scenario: Delegation gate is present in assembled prompt
- **WHEN** Megamind's prompt is assembled for an eligible parent turn
- **THEN** the workflow includes `<delegation_gate>` with positive delegation triggers, direct-execution criteria, coupling rules, and efficiency-over-parallelism priority

#### Scenario: Prompt does not mandate unconditional parallel delegation
- **WHEN** Megamind's prompt is assembled
- **THEN** neither the intro, workflow, nor spawn tool guide instructs dispatching independent work in parallel merely because it is independent or treating delegation as the unconditional default

### Requirement: Megamind prompt enforces binding lane fitness and delegation contract
The built-in Megamind prompt SHALL include `<lane_fitness>` stating that agent metadata `Permissions` override the `<tools>` list, `AVOID WHEN` rules are hard exclusions, granted skills or tools never override lane or permission boundaries, and tasks with no fitting specialist SHALL be executed directly. It SHALL also include `<delegation_contract>` requiring each delegated task to specify a bounded goal, allowed scope, validation owner, and required inputs.

#### Scenario: Lane fitness binds permissions over tools
- **WHEN** Megamind's prompt is assembled
- **THEN** `<subagents>` and `<lane_fitness>` state that `Permissions` override `<tools>` (including `read_only` agents with `bash`) and that unmatched tasks fall back to direct execution

#### Scenario: Delegation contract specifies required task brief fields
- **WHEN** Megamind's prompt is assembled
- **THEN** `<delegation_contract>` requires every delegated task to state a bounded goal and done-criteria, allowed scope, validation owner, and required inputs

### Requirement: Megamind stays active when a preset empties the roster
When the active preset disables every agent that `subagents` leaves available, Megamind SHALL remain selectable and active, and the batch tool SHALL remain active. The Megamind contribution SHALL state that no subagents are available and that work is to be done directly.

#### Scenario: Preset disables every agent
- **WHEN** a Megamind parent runs under a preset that disables every available agent
- **THEN** the prompt names no agents, says none are available and instructs direct execution, and Megamind and the batch tool remain active

#### Scenario: Fresh session starts on such a preset
- **WHEN** a fresh parent with a Megamind preference starts with that preset as `defaultPreset`
- **THEN** it starts as Megamind without a fallback-to-Default notice

#### Scenario: Spawn attempted with an empty roster
- **WHEN** Megamind submits a create task under that preset
- **THEN** the call is rejected before dispatch and identifies the unavailable agent
