# Spec Delta

## MODIFIED Requirements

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

### Requirement: Batch presentation
While a batch is pending, the TUI SHALL display one row per task in input order showing its subagent, 1-based task number, whether it started a new child or resumed an existing one, elapsed time, observed tool-use count, and current activity. Activity SHALL distinguish a task that holds no concurrency slot yet, a started task that has not yet called a tool, a running tool call showing that tool's name and a summarized input, and a terminal replied or failed state. The system MAY record tool names, summarized tool inputs, and per-call success or failure for this display, and MAY persist a capped trail of them in tool presentation details; such data SHALL be presented as observed activity and SHALL NOT be presented as a complete record of what a child did. Tool outputs SHALL NOT be recorded. Completed rendering SHALL summarize outcomes and allow per-task activity, prompt, child session ID, checkpoints, telemetry, and response to be expanded without showing raw envelope boundary markup.

An expanded batch SHALL additionally present the caller-supplied shared context once for the whole batch, labelled distinctly from the per-task prompt and positioned ahead of the per-task rows. Its content SHALL be taken from the shared context field of the batch's own tool call arguments and from no other source. It SHALL be bounded to at most ten rendered lines, and when content is omitted the display SHALL state how many lines were omitted. When the tool call arguments carry no shared context, the presentation SHALL still appear and SHALL report the absence rather than being suppressed. A collapsed batch SHALL NOT present the shared context. Presenting the shared context SHALL NOT alter the per-task prompt, which continues to show only that task's own instructions, and SHALL NOT alter model-facing content.

#### Scenario: Live blocking progress
- **WHEN** a batch is running
- **THEN** the user sees per-task elapsed time, tool count, and current activity update while the call remains pending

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

## ADDED Requirements

### Requirement: Skill grants are validated before dispatch
Every name in a task's `skills` SHALL match a skill loaded in the parent session at the time of the call. Any unknown name, non-string entry, or empty name SHALL reject the entire call before any task starts, identifying the task and the name. Repeated names within a task SHALL be deduplicated in first-occurrence order without rejection.

#### Scenario: Unknown skill rejects the batch
- **WHEN** any task's `skills` names a skill that is not loaded in the parent session
- **THEN** the call fails before any task starts and identifies the offending task and skill name

#### Scenario: Repeated skill names are collapsed
- **WHEN** a task's `skills` repeats a name
- **THEN** the call is accepted and the skill is granted once

### Requirement: Task rows show the child's model
Once a task's model has been resolved, its row header SHALL show that model as `provider/model-id` followed by its thinking level in parentheses, styled like the new/resume label. A queued task whose model is not yet resolved SHALL omit the model segment rather than showing a placeholder. A settled row SHALL continue to show the model and thinking level recorded for its interaction.

#### Scenario: Running task shows model
- **WHEN** a task acquires a slot and its model resolves to `codex/gpt-6.2-sol` with thinking level `medium`
- **THEN** its row header ends with `codex/gpt-6.2-sol (medium)`

#### Scenario: Queued task omits model
- **WHEN** a task is still queued
- **THEN** its row header shows no model segment

#### Scenario: Settled row keeps model after reload
- **WHEN** a settled batch is rendered from persisted tool details
- **THEN** each dispatched row still shows the model and thinking level its interaction ran with

### Requirement: Task rows show granted skills
When a child runs with orchestrator-granted skills, its row SHALL include a line between the header and the activity line reading `+ skills · [<names>]`, listing only granted skills that the child's definition does not already declare. The line SHALL be styled like the tool-count text, with the leading `+` styled as an added-diff marker. A row with no such skills SHALL omit the line. The line SHALL be width-bounded like other row lines.

#### Scenario: Granted skills are listed
- **WHEN** a task's child runs with granted skills `a` and `b` that its definition does not declare
- **THEN** its row shows `+ skills · [a, b]` beneath the header

#### Scenario: Definition-declared skills are not repeated
- **WHEN** a task grants a skill its definition already declares and no other skill
- **THEN** its row shows no `+ skills` line

#### Scenario: Dropped stale skill is visible on expansion
- **WHEN** a continued child's previously granted skill no longer resolves and is dropped
- **THEN** the expanded row states which granted skills were dropped, and the model-facing result is unchanged
