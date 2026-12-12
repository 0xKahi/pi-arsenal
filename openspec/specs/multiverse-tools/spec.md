# multiverse-tools Specification

## Purpose

Defines the blocking batch interface for creating and continuing durable children, including validation, ordering, results, and live presentation.

## Requirements

### Requirement: Batch interaction tool
While Multiverse is enabled and Megamind is active in a parent session, the system SHALL provide one tool accepting shared `context` and a non-empty ordered task array. Each task SHALL explicitly choose `create` with an enabled subagent and task text, or `continue` with a child session ID and task text, and MAY include a short name. Either kind of task MAY include `skills`, a list of skill names to grant the child. The entire request SHALL be validated before dispatch.

#### Scenario: Create and continue in one batch
- **WHEN** a valid batch mixes new-child and existing-child tasks
- **THEN** every task is dispatched according to its action under the shared concurrency limit

#### Scenario: Invalid target rejects before dispatch
- **WHEN** any create target is unavailable or any continued child is invalid, unavailable from the active parent branch, or owned by another parent
- **THEN** the call fails before any task starts and identifies the offending task

#### Scenario: Empty batch rejected
- **WHEN** the task array is empty
- **THEN** the call fails before dispatch

#### Scenario: Task grants skills
- **WHEN** a create or continue task includes `skills` naming skills loaded in the parent session
- **THEN** the call is accepted and the child of that task receives those skills

### Requirement: Spawn admission uses resolved activation
The registered spawn tool SHALL admit execution only from an enabled, eligible Megamind parent. Admission and create-target validation SHALL use the same resolved session registry and SHALL NOT reload definitions or rebuild prompts. A disabled feature, Default parent, or enabled child SHALL be rejected before dispatch even if the registered tool is invoked directly.

#### Scenario: Disabled execution is refused
- **WHEN** spawn is invoked while Multiverse is disabled
- **THEN** the tool rejects the call without constructing an SDK child or writing a dispatch manifest

#### Scenario: Default or child execution is refused
- **WHEN** spawn is invoked from Default or an enabled child session
- **THEN** the tool rejects the call before dispatch

#### Scenario: Unknown declared capability does not reject a target
- **WHEN** an enabled registered agent has unknown tool or skill names
- **THEN** those names alone do not cause create-target validation to reject the agent

### Requirement: Blocking interactions and reusable sessions
The tool SHALL block until every dispatched interaction is terminal. A child SHALL receive one prompt per task interaction, but its durable conversation SHALL remain available to later calls. V1 SHALL not expose individual mid-interaction steer, status, cancel, or revive operations.

#### Scenario: New child remains reusable
- **WHEN** a create task finishes
- **THEN** its result includes a durable child session ID that a later continue task can use

#### Scenario: Continued child sees prior context
- **WHEN** a later task continues a child from an available checkpoint
- **THEN** the child processes the new prompt with the conversation context from that checkpoint

### Requirement: One interaction per child per batch
A batch SHALL NOT target the same child session more than once. Such a request SHALL be rejected before dispatch rather than implicitly serializing prompts against that child.

#### Scenario: Duplicate child target
- **WHEN** two continue tasks name the same child session
- **THEN** the entire call is rejected before any task starts

### Requirement: All-settled ordered results
A dispatched task failure SHALL NOT stop sibling tasks. The tool SHALL return one result per dispatched task in input order, irrespective of completion order. Only pre-dispatch rejection SHALL make the whole call an opaque tool error.

#### Scenario: Mixed outcomes
- **WHEN** one dispatched interaction fails and siblings succeed
- **THEN** all entries are returned in input order with their individual outcomes

#### Scenario: Every task fails
- **WHEN** every dispatched interaction fails
- **THEN** the tool still returns one failed entry per task

#### Scenario: Batch aborted after dispatch
- **WHEN** the batch is aborted after at least one task was dispatched
- **THEN** the tool returns an ordered entry for every input task, preserving completed results and marking running or queued tasks aborted

### Requirement: Computed result envelope
Each result entry SHALL contain the subagent name, the durable child session ID, terminal status, an error message when the interaction failed before producing a usable child response, a truncation notice when the body was capped, and the successful child's final message verbatim. A task's position in the ordered response, encoded in its boundary, SHALL be its correlation key; the envelope SHALL NOT include a separately numbered interaction identifier, a checkpoint identifier, or any file-touch data. The envelope SHALL not infer write conflicts or trust child self-report for computed fields.

#### Scenario: Frame shape is fixed
- **WHEN** a batch of two tasks settles with the first succeeding and the second failing before any child response
- **THEN** model-facing content is exactly a header line naming the task count and the per-call boundary token, followed by one frame per task of the form

```
Spawn results (2) · boundary a4f9c2

--TASK_1_START-a4f9c2--
agent: fixer
childSessionId: 018f2c7a-1d3e-4b90-9c11-5a7e0b2d4f86
status: success
--TASK_1_RESPONSE-a4f9c2--
<the child's final assistant message, verbatim>
--TASK_1_END-a4f9c2--

--TASK_2_START-a4f9c2--
agent: explorer
childSessionId: 0192ab44-77c1-4de2-8f03-6b1c9d5e2a10
status: failure
error: Child "0192ab44" is not reachable on this branch; no usable reference exists here.
--TASK_2_RESPONSE-a4f9c2--
--TASK_2_END-a4f9c2--
```

#### Scenario: Optional lines are absent when they do not apply
- **WHEN** a task succeeds and its body was not capped
- **THEN** its frame carries only `agent`, `childSessionId`, and `status`, with no error line and no truncation line

#### Scenario: New child identity is returned
- **WHEN** a create task reaches a terminal state after creating its session
- **THEN** its result identifies the durable child session even if the interaction failed or was aborted

#### Scenario: Successful body is unvalidated
- **WHEN** a successful child ignores its suggested report shape
- **THEN** its final message is still returned verbatim inside a valid computed frame

#### Scenario: Failed interaction
- **WHEN** an interaction fails before producing a usable final response
- **THEN** its frame contains the failure and no fabricated body

#### Scenario: Envelope cannot be forged
- **WHEN** a child body contains markup resembling envelope boundaries
- **THEN** the boundary's per-call random component is never disclosed to the child, so system-generated boundaries remain unambiguous

### Requirement: Model-facing content is actionable
The tool's model-facing `content` SHALL consist solely of the computed result envelope and SHALL contain no other field, label, or commentary. It SHALL omit duration, token and request counts, model identity, cost, checkpoint identifiers, interaction identifiers, caller-supplied task names, numeric task index fields, file paths, and session-file paths. Those values SHALL remain available in tool presentation details and the durable run manifest. Partial updates published while the call is pending SHALL carry a short fixed receipt in `content` and place live progress in tool presentation details, so per-task progress text never enters model context.

#### Scenario: Envelope is the only model-facing content
- **WHEN** a batch settles
- **THEN** model-facing content contains the header line, one frame per task in input order, and nothing else

#### Scenario: Telemetry split
- **WHEN** a batch finishes
- **THEN** telemetry is available to the user but absent from model-facing content

#### Scenario: Progress stays out of model context
- **WHEN** the tool publishes a partial update while tasks are still running
- **THEN** model-facing content carries only a fixed receipt line and the per-task progress state is present in tool presentation details instead

#### Scenario: No authoritative file-change account
- **WHEN** a batch finishes
- **THEN** no envelope, tool presentation detail, or manifest field reports which files a child changed as an account of its work, and the child's own session file remains the source of truth

### Requirement: Batch presentation
While a batch is pending, the TUI SHALL show one row per task in input order, as a tree whose header reads `agent [n] · new|resume · elapsed`, followed by the model line, context line, skills line when present, and a `count · activity` line. Activity SHALL distinguish queued, started without tool calls, a running tool call with name and summarized input, and replied or failed. Completed rendering SHALL summarize outcomes and allow activity, prompt, child session ID, checkpoints, telemetry, and response to be expanded without raw envelope markup, and legacy persisted details SHALL still render.

#### Scenario: Live blocking progress
- **WHEN** a batch is running
- **THEN** the user sees per-task elapsed time, tool count, and current activity update while the call remains pending

#### Scenario: Row layout
- **WHEN** a started task is displayed
- **THEN** its header reads `agent [n] · new|resume · elapsed` and is followed by its model line, context line, and a `count · activity` line in that order

#### Scenario: Queued task is distinguishable
- **WHEN** more tasks are admitted than the concurrency pool can run at once
- **THEN** tasks still waiting for a slot are shown as queued and distinguished from started tasks that have not yet called a tool

#### Scenario: Activity survives for expansion
- **WHEN** a settled batch is expanded after the turn ends
- **THEN** the recorded activity trail, prompt, child session ID, checkpoints, telemetry, and response are visible to the user

#### Scenario: Shared context is visible on expansion
- **WHEN** a batch dispatched with a shared context is expanded
- **THEN** that shared context is shown once, ahead of the per-task rows, under a label distinct from the per-task prompt

#### Scenario: Long shared context is bounded
- **WHEN** an expanded batch's shared context exceeds ten rendered lines
- **THEN** at most ten lines are shown and the display states how many further lines were omitted

#### Scenario: Missing shared context is reported
- **WHEN** an expanded batch's tool call arguments carry no shared context
- **THEN** the shared context presentation still appears and reports the absence instead of being omitted

#### Scenario: Collapsed batch omits shared context
- **WHEN** a batch is displayed collapsed
- **THEN** no shared context is shown

#### Scenario: Per-task prompt stays task-scoped
- **WHEN** a batch with a shared context is expanded
- **THEN** each task's prompt shows only that task's own instructions and does not repeat the shared context

#### Scenario: Child content cannot corrupt the display
- **WHEN** a child's tool arguments or final message contain escape sequences or over-width text
- **THEN** the rendered output is sanitized and width-bounded, and the parent TUI neither misrenders nor fails

#### Scenario: Completed summary
- **WHEN** a batch settles
- **THEN** collapsed and expanded views distinguish success, failure, and abort and expose child session IDs

#### Scenario: Spinner ticks do not rebuild unchanged rows
- **WHEN** only the spinner frame or elapsed clock advances
- **THEN** unchanged rows and the expanded layout are reused and only the changing segments are updated

#### Scenario: Resize and theme change
- **WHEN** the terminal is resized or the theme changes while rows are cached
- **THEN** the next render uses the new width and colors

#### Scenario: Legacy details still render
- **WHEN** a batch persisted by an earlier version with no live context data is rendered
- **THEN** it renders without error and shows context as unknown where no value was recorded

#### Scenario: Observed activity only
- **WHEN** activity is recorded or persisted
- **THEN** only tool names, summarized inputs, and per-call outcome in a capped trail are kept, tool outputs are not, and it is presented as observed rather than complete

#### Scenario: Timer advances between events
- **WHEN** a running task emits no events for several seconds
- **THEN** its elapsed time keeps advancing

#### Scenario: Cached static rows
- **WHEN** only the spinner frame or elapsed clock changes
- **THEN** unchanged rows and the expanded layout are reused and no static work is repeated, while changes to row data, width, theme, host invalidation, or expansion re-render correctly

### Requirement: Skill grants are validated before dispatch
Every name in a task's `skills` SHALL match a skill loaded in the parent session at the time of the call. Any unknown name, non-string entry, or empty name SHALL reject the entire call before any task starts, identifying the task and the name. Repeated names within a task SHALL be deduplicated in first-occurrence order without rejection.

#### Scenario: Unknown skill rejects the batch
- **WHEN** any task's `skills` names a skill that is not loaded in the parent session
- **THEN** the call fails before any task starts and identifies the offending task and skill name

#### Scenario: Repeated skill names are collapsed
- **WHEN** a task's `skills` repeats a name
- **THEN** the call is accepted and the skill is granted once

### Requirement: Task rows show the child's model
Once a task's model resolves, its row SHALL show a model line directly beneath the header using the shared thinking meter, for example `gpt-6.1-sol ▮▮▮▯▯▯ medium (openai-codex)`. A queued task with no resolved model SHALL omit the line. A settled row SHALL keep the model and level recorded for its interaction, and each row in a mixed-model batch SHALL show its own task's model.

#### Scenario: Running task shows model
- **WHEN** a task acquires a slot and its model resolves to provider `openai-codex`, id `gpt-6.1-sol`, with thinking level `medium`
- **THEN** its model line reads `gpt-6.1-sol ▮▮▮▯▯▯ medium (openai-codex)`

#### Scenario: Queued task omits model
- **WHEN** a task is still queued
- **THEN** its row shows no model line

#### Scenario: Settled row keeps model after reload
- **WHEN** a settled batch is rendered from persisted tool details
- **THEN** each dispatched row still shows the model and thinking level its interaction ran with

#### Scenario: Mixed models in one batch
- **WHEN** two tasks of one batch run on different models or thinking levels
- **THEN** each row shows only its own model and level

### Requirement: Task rows show granted skills
When a child runs with orchestrator-granted skills, its row SHALL include a line immediately above the `count · activity` line and below the context line reading `+ skills · [<names>]`, listing only granted skills that the child's definition does not already declare. The line SHALL be styled like the tool-count text, with the leading `+` styled as an added-diff marker. A row with no such skills SHALL omit the line. The line SHALL be width-bounded like other row lines and its names sanitized.

#### Scenario: Granted skills are listed
- **WHEN** a task's child runs with granted skills `a` and `b` that its definition does not declare
- **THEN** its row shows `+ skills · [a, b]` above the `count · activity` line

#### Scenario: Definition-declared skills are not repeated
- **WHEN** a task grants a skill its definition already declares and no other skill
- **THEN** its row shows no `+ skills` line

#### Scenario: Dropped stale skill is visible on expansion
- **WHEN** a continued child's previously granted skill no longer resolves and is dropped
- **THEN** the expanded row states which granted skills were dropped, and the model-facing result is unchanged

### Requirement: Task rows show child context usage
A started task's row SHALL show a context line using the shared context meter beneath the model line, for example `ctx ▰▰▱▱▱▱▱▱ 25% (500k)`. It SHALL show live occupancy while running, unknown until a first value exists, and the authoritative occupancy of the child's current branch once settled. Queued rows SHALL omit it, the activity line SHALL carry no context segment, and the value SHALL never reach model-facing content.

#### Scenario: Live occupancy
- **WHEN** a running child's occupancy updates from an assistant response
- **THEN** its context line updates without waiting for the task to settle

#### Scenario: Replied task shows context usage
- **WHEN** a task replies and its child's branch occupies 125,000 tokens of a 500,000-token context window
- **THEN** its context line reads `ctx ▰▰▱▱▱▱▱▱ 25% (500k)` and its activity line reads `<n> tools · ↩ replied`

#### Scenario: Million-token window is compact
- **WHEN** a settled child's model has a 1,000,000-token context window
- **THEN** the window is shown as `(1.0M)`

#### Scenario: Low usage matches timer style
- **WHEN** a child's raw context occupancy is at most 20%
- **THEN** the meter is styled as success per the shared context meter

#### Scenario: Warning threshold
- **WHEN** a child's raw context occupancy is above 20% and at most 50%
- **THEN** the meter is styled as a warning

#### Scenario: Error threshold
- **WHEN** a child's raw context occupancy is above 50%
- **THEN** the meter is styled as an error

#### Scenario: Usage is cumulative across resumes
- **WHEN** a child is continued in a later batch and settles again
- **THEN** its row shows the occupancy of the child's whole current branch, not only tokens from the latest interaction

#### Scenario: Unsettled rows omit context usage
- **WHEN** a task is queued
- **THEN** its row shows no context line, and a started running task shows a live or unknown meter instead

#### Scenario: Unknown usage is omitted
- **WHEN** a started child's context window or token count is unknown
- **THEN** its context line shows `?` rather than zero or a fabricated value

#### Scenario: Context usage survives reload
- **WHEN** a settled batch is rendered from persisted tool details
- **THEN** each row whose interaction recorded context usage still shows the same meter

#### Scenario: Older persisted results still render
- **WHEN** a settled batch persisted before context usage was recorded is rendered
- **THEN** its rows render with an unknown context meter and without error

#### Scenario: Model-facing result is unchanged
- **WHEN** a batch settles
- **THEN** the model-facing result envelope contains no context usage

### Requirement: Expanded batch shows shared context
An expanded batch SHALL present the shared context from its own tool call arguments once, labelled distinctly from per-task prompts and ahead of the rows, bounded to ten rendered lines with the omitted count stated. Absence SHALL be reported rather than suppressed, a collapsed batch SHALL NOT show it, and it SHALL NOT alter per-task prompts or model-facing content.

#### Scenario: Source is the call arguments only
- **WHEN** an expanded batch renders its shared context
- **THEN** the content comes only from that call's `context` argument
