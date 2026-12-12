## ADDED Requirements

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

## MODIFIED Requirements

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

### Requirement: Batch abort propagation
Aborting the batch SHALL abort every running interaction, prevent queued tasks from starting, preserve completed results, dispose hydrated runtimes, and retain all durable child sessions and the aborted manifest. An interaction whose abort signal is already set SHALL be cancelled before its runtime is created or its prompt is sent, and SHALL NOT write to its child session.

#### Scenario: Abort mixed batch
- **WHEN** abort occurs after some tasks finish while others run or wait
- **THEN** completed results survive, running and queued tasks are marked aborted, and no child session is deleted

#### Scenario: Already-aborted interaction
- **WHEN** the abort signal is set before an interaction acquires its runtime
- **THEN** no runtime is created, no prompt is sent, and the task is reported aborted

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
