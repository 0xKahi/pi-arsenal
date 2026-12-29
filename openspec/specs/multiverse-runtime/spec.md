# multiverse-runtime Specification

## Purpose

Defines durable child storage, branch-aware conversation reuse, runtime hydration, extension and model behavior, concurrency, abort, observation, and historical manifests.

## Requirements

### Requirement: Durable parent-scoped child storage
Every created child SHALL use a persistent Pi JSONL session stored under `~/.arsenal/subagent_sessions/`, grouped by a stable working-directory key and parent session ID. The child SHALL have its own stable session ID, and its JSONL conversation SHALL remain after an interaction runtime is disposed or the parent process exits.

#### Scenario: Child survives runtime disposal
- **WHEN** a child interaction finishes and its runtime is disposed
- **THEN** the session ID and JSONL remain available for a later interaction

#### Scenario: Parent grouping
- **WHEN** different parent sessions create children in the same working directory
- **THEN** their child files are organized under distinct parent-session groups

### Requirement: Runtime hydration per interaction
For each interaction, the system SHALL open the selected child session and checkpoint, construct a fresh AgentSession with the definition resolved from the active registry and the current runtime environment, run the prompt, persist the resulting checkpoint, and dispose the runtime on every terminal path. The logical child session SHALL not be deleted by disposal.

#### Scenario: Continue after process restart
- **WHEN** a parent later continues a persisted child and no runtime is resident
- **THEN** the child is hydrated from disk and retains its selected conversation context

#### Scenario: Disposal on failure or abort
- **WHEN** an interaction fails or is aborted
- **THEN** any created runtime is disposed while the child transcript remains recoverable

### Requirement: Execution context remains current
A spawn call SHALL use the current parent session, selected model, thinking level, and active-branch child references rather than values frozen at extension load or session start. Definition lookups SHALL reuse the active registry without re-reading files or rebuilding parent prompts. Fresh child extension instances SHALL initialize their own activation state rather than share a process-global registry.

#### Scenario: Model changed since activation
- **WHEN** a parent changes its model or thinking level before invoking spawn
- **THEN** the interaction uses those current parent values for fallback resolution

#### Scenario: Branch changed since activation
- **WHEN** a parent navigates its conversation tree before continuing a child
- **THEN** continuation eligibility and checkpoint selection use the current active branch

### Requirement: Parent-branch-aware child checkpoints
Each completed or aborted child interaction SHALL be correlated with the parent branch by recording the child session ID and latest valid child leaf checkpoint in the branch-scoped parent tool-result details; the manifest MAY duplicate it for recovery. Continuing a child SHALL select its latest referenced checkpoint from tool results on the active parent branch and branch the child conversation from it. A checkpoint is valid when the child session can resolve that entry and build context through it; after an abort this may be the newest persisted aborted entry or, when no new valid entry exists, the prior checkpoint. A child created only on another parent branch SHALL not be implicitly available.

#### Scenario: Parent alternatives create child alternatives
- **WHEN** a parent returns to an earlier branch and continues a child referenced there
- **THEN** the new child interaction branches from that parent branch's last child checkpoint rather than from an abandoned child path

#### Scenario: Child exists only on another branch
- **WHEN** the active parent branch contains no available reference to a child created elsewhere
- **THEN** continuation is rejected rather than importing the other branch implicitly

#### Scenario: Parent fork
- **WHEN** a new parent session is forked from history containing child references
- **THEN** it does not gain write ownership of the original parent's children, and V1 provides no import path

#### Scenario: Aborted interaction checkpoint
- **WHEN** an interaction is aborted after appending a valid child entry
- **THEN** the parent reference records that entry as the latest checkpoint; if no new valid entry exists, it retains the prior checkpoint

### Requirement: One active writer per child within Multiverse
Multiverse SHALL run at most one interaction against a child session at a time within its managed runtime. Duplicate use in one batch SHALL be rejected. Cross-process writer leases and simultaneous external-session protection SHALL be deferred beyond V1.

#### Scenario: Managed interaction already running
- **WHEN** another managed interaction attempts to hydrate the same child while it is active
- **THEN** the later interaction does not open a second writer

### Requirement: Global concurrency scheduling
All batch tasks SHALL share one capacity pool equal to configured `maxConcurrency`. Capacity SHALL not be reserved per subagent, and a queued task SHALL begin when any running task releases a slot.

#### Scenario: Mixed batch respects limit
- **WHEN** a batch exceeds capacity and mixes subagent types
- **THEN** no more than the global limit run at once in any combination

#### Scenario: Slot refilled
- **WHEN** a running task becomes terminal while work remains queued
- **THEN** an eligible queued task starts promptly

### Requirement: Current extensions load in child runtimes
A child SHALL rediscover and initialize the user's currently available extensions, including pi-arsenal, without snapshotting or inheriting parent extension instances. After discovery, pi-arsenal SHALL use the child identity entry to suppress Megamind and apply the definition's registered tool subset, and SDK resource loading SHALL keep V1's empty bundled skill lists. Multiverse SHALL NOT impose these policies on a session opened directly while disabled.

#### Scenario: Provider extension remains usable
- **WHEN** the current environment contains an extension-provided model provider
- **THEN** a child can load that extension and resolve its provider

#### Scenario: Extension changes between interactions
- **WHEN** the installed extension set changes before a child is reopened
- **THEN** the reopened child uses the current extension environment

#### Scenario: Council enabled
- **WHEN** a child loads an enabled council extension
- **THEN** V1 may allow the connection even though council tools absent from the child allowlist remain inactive

#### Scenario: Unused discovery is skipped
- **WHEN** a child runtime is created
- **THEN** themes, prompt templates, and project context files are not discovered for it

#### Scenario: Tools and skills preserved
- **WHEN** a child with declared and granted skills and an extension-provided tool is created
- **THEN** those skills and that tool are available exactly as before

#### Scenario: Council limitation
- **WHEN** a child loads an enabled council extension
- **THEN** the connection is not guaranteed to be avoided, and later dynamic extension changes may alter the active set

#### Scenario: Unused discovery is skipped
- **WHEN** a child runtime is created
- **THEN** themes, prompt templates, and project context files are not discovered, while extensions, extension tools and providers, and declared and granted skills stay available

### Requirement: Subagent model resolution
For each interaction, the effective configured model SHALL be formed by applying the spawn call's active preset fields over the subagent model settings. That effective configured model SHALL be preferred and the current parent model SHALL be the fallback. Missing preset entries and fields SHALL fall back to subagent configuration before existing parent inheritance applies. The first candidate with successfully resolved authentication SHALL run, requested reasoning SHALL be clamped to supported levels, and failure reasons SHALL accumulate without stopping siblings. An unavailable or unauthenticated effective configured model SHALL retain the existing parent-model runtime fallback; preset composition SHALL NOT introduce an additional retry of the underlying subagent model.

#### Scenario: Configured model works
- **WHEN** the effective configured model resolves and authenticates
- **THEN** it is used

#### Scenario: Fallback works
- **WHEN** the effective configured model is absent or unauthenticated and the parent model is usable
- **THEN** the parent model is used

#### Scenario: No candidate works
- **WHEN** no candidate can be used
- **THEN** only that interaction fails with accumulated reasons

#### Scenario: Preset reasoning override
- **WHEN** the active preset supplies reasoning for an agent
- **THEN** that reasoning overrides the subagent setting and is clamped to the model actually selected at runtime

#### Scenario: Unavailable preset model
- **WHEN** the active preset overrides a subagent model with an unavailable model and the parent model is usable
- **THEN** runtime uses the parent model rather than adding a retry of the underlying subagent model

### Requirement: Preset selection is fixed per spawn call
Each spawn call SHALL capture its active preset, effective subagent configurations, and effective subagent availability before dispatch. That selection SHALL apply to both create and continue tasks, including tasks queued by concurrency limits. A later preset switch SHALL affect subsequent spawn calls only and SHALL NOT change models, reasoning, or availability in already-dispatched batches. Continuations SHALL use the new call's configuration rather than retaining the previous interaction's preset.

#### Scenario: New child after switch
- **WHEN** a parent switches from default to smart and then creates a child
- **THEN** the new interaction resolves its model using smart

#### Scenario: Continued child after switch
- **WHEN** a child last ran under default and a later spawn call continues it after smart is selected
- **THEN** the child retains its conversation checkpoint but resolves the new interaction's model using smart

#### Scenario: Switch while batch is pending
- **WHEN** a batch was dispatched under smart and the user selects another preset while some tasks are running or queued
- **THEN** all tasks in that batch retain smart's captured configuration and only later spawn calls use the new selection

#### Scenario: Switch disables an agent with queued tasks
- **WHEN** a batch has queued visualizer tasks and the user switches to a preset that disables visualizer
- **THEN** those tasks still run, and later spawn calls cannot create or continue visualizer children

### Requirement: No authoritative file-change record
The runtime SHALL NOT derive, persist, or report a set of files a child changed as an account of its work, in any interaction result, tool presentation detail, durable manifest, or model-facing content. No per-interaction touch ledger SHALL exist. The runtime MAY observe a child's tool events to drive live batch presentation, recording tool names, summarized tool inputs, and per-call success or failure; it SHALL NOT record tool outputs and SHALL NOT aggregate those observations into a file-change account. A child's own session file remains the complete record of what that child did.

#### Scenario: File tool is not recorded as a change account
- **WHEN** a child invokes a file-modifying tool
- **THEN** no per-interaction path set is derived, and no interaction result, tool presentation detail, or manifest field reports which files that child changed

#### Scenario: Activity observation is permitted
- **WHEN** a child invokes any tool while its batch is pending
- **THEN** the runtime may surface that tool's name, a summarized input, and its success or failure as live activity, without implying a complete account of the child's changes

#### Scenario: Change inspection uses the child session file
- **WHEN** a user needs to know what a child actually did
- **THEN** that child's durable session file and the shared working directory remain the sources of that information

### Requirement: Batch abort propagation
Aborting the batch SHALL abort every running interaction, prevent queued tasks from starting, preserve completed results, dispose hydrated runtimes, and retain all durable child sessions and the aborted manifest. An interaction whose abort signal is already set SHALL be cancelled before its runtime is created or its prompt is sent, and SHALL NOT write to its child session.

#### Scenario: Abort mixed batch
- **WHEN** abort occurs after some tasks finish while others run or wait
- **THEN** completed results survive, running and queued tasks are marked aborted, and no child session is deleted

#### Scenario: Already-aborted interaction
- **WHEN** the abort signal is set before an interaction acquires its runtime
- **THEN** no runtime is created, no prompt is sent, and the task is reported aborted

### Requirement: Output capping
Captured child output SHALL be bounded by a threshold set far above any legitimate final message, so it fires only on pathological output such as a loop or a file dump and ordinary subagent responses are never reduced. An oversized body SHALL be reduced, marked truncated by an inline marker at its cut point, and accompanied by a notice stating that the output was cut, without changing its execution status. The notice SHALL state the cut as a fact and SHALL NOT direct the parent to any remedy, including continuing the child, nor depend on the child's session file path or checkpoint identifier.

#### Scenario: Successful output truncated
- **WHEN** a successful child's output exceeds the cap
- **THEN** it remains successful, carries an inline marker at the cut point, and reports the cut without proposing a recovery action

#### Scenario: Routine output is not reduced
- **WHEN** a child produces ordinary verbose output within the threshold
- **THEN** its body is returned whole and no truncation notice appears

### Requirement: Invisible run manifest
Every batch that dispatched work SHALL append exactly one non-rendered parent custom entry describing its outcome, its input task list, and per task the child session ID, subagent, terminal status, checkpoints, error, model, duration, and usage. The entry SHALL carry references rather than content, and SHALL NOT embed a child's response body or any other copy of child output; a child's output SHALL remain reachable by opening the recorded child session. Rejected pre-dispatch calls SHALL append none.

#### Scenario: Completed manifest
- **WHEN** a dispatched batch completes
- **THEN** one completed manifest is stored outside model context and normal display

#### Scenario: Aborted manifest
- **WHEN** a dispatched batch is aborted
- **THEN** one aborted manifest retains the work and expenditure recorded so far

#### Scenario: Manifest carries no child output
- **WHEN** a batch whose children produced large responses is recorded
- **THEN** the stored entry holds each child's session ID and terminal state but no response body, so the parent session does not accumulate a duplicate copy of child output

#### Scenario: Task that never reached a child
- **WHEN** a dispatched task fails before a child session exists, such as an unreachable continuation target
- **THEN** the manifest still records that task, its input, and its failure, since no child session exists to hold them

### Requirement: Codemode loads in children that declare it
When the resolved subagent definition declares `codemode` in its tools, the hydrated child runtime SHALL make Pi's codemode tool available. When the definition doesn't declare it, the child runtime SHALL NOT load codemode. This SHALL hold whatever the user's codemode settings are, including default-tool selections and a disabled built-in codemode extension.

#### Scenario: Declared codemode is available
- **WHEN** a child is hydrated from a definition whose tools include `codemode`
- **THEN** the child's active tools include `codemode`

#### Scenario: Undeclared codemode is absent
- **WHEN** a child is hydrated from a definition whose tools omit `codemode`
- **THEN** the child runtime does not load codemode and `codemode` is not among its tools

#### Scenario: User settings do not disable declared codemode
- **WHEN** the user's settings disable the built-in codemode extension or omit `codemode` from default tools, and a child's definition declares `codemode`
- **THEN** that child still has `codemode` active

#### Scenario: Reopened child adopts the current declaration
- **WHEN** a persisted child is continued after its definition gains or loses `codemode`
- **THEN** the newly hydrated runtime loads codemode only if the current definition declares it

### Requirement: Child codemode scripts are limited to the child's tools
Within a child, codemode scripts SHALL only be able to call tools that are active in that child, apart from codemode itself. Declaring `codemode` SHALL NOT give a child access to registered tools its definition does not declare, including Multiverse orchestration tools.

#### Scenario: Read-only child cannot edit through codemode
- **WHEN** a child declares `codemode` but neither `edit` nor `write`, and a codemode script tries to call them
- **THEN** those tools are not callable from the script

#### Scenario: Child cannot spawn through codemode
- **WHEN** a child declares `codemode` and a codemode script looks for or calls `spawn`
- **THEN** `spawn` is not callable from the script

### Requirement: Children load granted skills
A child interaction SHALL load the skills its definition declares plus its effective granted skills. Granted skills SHALL be the parent's loaded skill definitions, so a skill contributed to the parent by an extension is grantable even if the child's own resource discovery would not find it. A granted skill SHALL appear in the child's available skills exactly once.

#### Scenario: Granted skill is available to the child
- **WHEN** a task grants a skill the child's definition does not declare
- **THEN** that skill is listed in the child's available skills for the interaction

#### Scenario: Extension-provided parent skill is grantable
- **WHEN** a task grants a skill that only an extension in the parent session provides
- **THEN** the child receives that skill for the interaction

#### Scenario: Grant overlapping the definition
- **WHEN** a task grants a skill the child's definition already declares
- **THEN** the child has that skill once

### Requirement: Granted skills follow the parent branch
Each child interaction SHALL record its effective granted skills in the branch-scoped parent tool-result details alongside its checkpoint. Continuing a child SHALL restore the granted skills recorded for that child on the active parent branch, unioned with any skills the continue task grants. Grants recorded only on another parent branch SHALL NOT be restored.

#### Scenario: Grant persists across continue
- **WHEN** a child created with a granted skill is later continued without `skills`
- **THEN** the continued interaction still has that skill

#### Scenario: Continue extends grants
- **WHEN** a continue task grants a skill not previously granted
- **THEN** the interaction has both the earlier and the new grants, and later continues restore both

#### Scenario: Grant from another branch is not restored
- **WHEN** the parent navigates to a branch before a skill was granted and continues the child
- **THEN** that skill is not restored

### Requirement: Stale granted skills are dropped
When a restored granted skill no longer resolves against the parent's loaded skills, the interaction SHALL proceed without it rather than fail. The dropped names SHALL be recorded for user-facing presentation only and SHALL NOT appear in model-facing content, and they SHALL NOT be recorded as granted for that interaction.

#### Scenario: Removed skill does not fail continue
- **WHEN** a child is continued and one of its recorded granted skills is no longer loaded in the parent
- **THEN** the interaction runs without that skill and the task does not fail on its account

#### Scenario: Dropped skill is not restored later
- **WHEN** a skill was dropped from an interaction and the child is continued again without granting it
- **THEN** the skill is not restored even if it has become available again

### Requirement: Per-interaction usage telemetry
Usage recorded for an interaction SHALL count only model usage produced during it: assistant responses, input tokens, output tokens, and cost. It SHALL exclude earlier interactions and abandoned branches, and an aborted or failed interaction SHALL report usage spent before it stopped.

#### Scenario: New child, single interaction
- **WHEN** a new child completes one interaction that makes two model requests
- **THEN** that interaction's telemetry reports two requests and the summed tokens and cost of those two responses

#### Scenario: Continued child
- **WHEN** a child that already completed an earlier interaction is continued and completes a second interaction
- **THEN** the second interaction's telemetry reports only the second interaction's usage, not the earlier interaction's usage added to it

#### Scenario: Rewound child
- **WHEN** a child is resumed from an earlier checkpoint so that a later branch is abandoned, and the new interaction completes
- **THEN** the new interaction's telemetry excludes usage recorded on the abandoned branch

#### Scenario: Aborted interaction
- **WHEN** an interaction is aborted after at least one model response finished
- **THEN** its telemetry reports the usage of the responses that finished before the abort

#### Scenario: Batch totals
- **WHEN** a batch's per-task telemetry is summed into the run manifest
- **THEN** the total equals the sum of each interaction's own usage, with no interaction's usage counted more than once

#### Scenario: Retried response
- **WHEN** a response fails and the child automatically retries so that three responses finish
- **THEN** telemetry reports all three responses' usage and the final reply text comes from the last assistant response


#### Scenario: Each finished response counted once
- **WHEN** usage is accumulated as responses finish, including retried responses and those finished before an abort
- **THEN** every finished response is counted exactly once

### Requirement: Child prompts are delivered literally
The task text sent to a child SHALL reach the child as one literal user message. Text that resembles a prompt template, slash command, skill command, or file reference SHALL NOT be expanded or executed by the child's runtime.

#### Scenario: Command-like task text
- **WHEN** a task's text begins with `/` or contains `@file` or template placeholders
- **THEN** the child receives exactly that text and no command, template, or file expansion occurs

### Requirement: Live child context usage
While a child interaction runs, its context occupancy SHALL be reported as live progress and never as model-facing content.

#### Scenario: Occupancy follows assistant responses
- **WHEN** a running child finishes an assistant message with valid usage
- **THEN** its live occupancy updates from that usage

#### Scenario: Not refreshed per token
- **WHEN** a child streams a long response
- **THEN** no context-usage query is made for individual streamed tokens or render ticks

#### Scenario: Sources and coalescing
- **WHEN** a child finishes assistant messages and tool rounds
- **THEN** occupancy updates from each valid message's usage and is refined from the session's reported usage at most once per completed tool round, never per token or UI tick

### Requirement: Child context usage baseline and settle
A resumed child SHALL show its branch occupancy before its first new response, and occupancy SHALL be unknown after compaction until fresh usage arrives. One authoritative reading SHALL be taken per child as it settles, before the batch completes, including failed and aborted children.

#### Scenario: Resumed child shows starting occupancy
- **WHEN** an existing child is continued
- **THEN** its occupancy from the active branch is shown before it produces a new response

#### Scenario: Compaction makes occupancy unknown
- **WHEN** a child's context is compacted during an interaction
- **THEN** occupancy is unknown until a later valid usage is observed

#### Scenario: Settled reading before the batch ends
- **WHEN** a child settles in a running batch
- **THEN** its authoritative occupancy is recorded before the batch result is returned

#### Scenario: Model-facing content unchanged
- **WHEN** live and settled occupancy are recorded
- **THEN** the result envelope and model-facing content are identical to what they were without them

### Requirement: Child session index lookups use own keys only
Resolving a child session by ID from stored indexes or in-memory maps SHALL consider only keys the index itself defines. IDs such as `__proto__`, `constructor`, or `toString` SHALL be treated as unknown children and SHALL NOT resolve to inherited object members.

#### Scenario: Prototype-named ID
- **WHEN** a `continue` task targets the child ID `constructor`
- **THEN** the call fails before dispatch as an unknown child

### Requirement: Failures are reported clearly and sanitized
A failed or aborted interaction SHALL carry a single human-readable reason that omits terminal control sequences, stack traces, and raw nested error objects, and that states whether the cause was a model request failure, a missing response, or an abort. The same sanitization SHALL apply to every surface that displays error or child-provided text.

#### Scenario: Model request failure
- **WHEN** the child's model returns an error response
- **THEN** the interaction fails with a readable reason that includes the provider's message with control characters removed

#### Scenario: Escape sequences in error text
- **WHEN** an error message contains terminal escape sequences
- **THEN** the displayed reason contains none of them

### Requirement: Model attribution is per task
Each task's telemetry, progress, and manifest entry SHALL name the model and thinking level that task's child ran with.

#### Scenario: Mixed-model batch attribution
- **WHEN** one batch runs tasks on two different models
- **THEN** each task's telemetry, row, and manifest entry name its own model and level, and no batch-level label uses the first task's model
