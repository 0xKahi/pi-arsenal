# multiverse-child-session-view Specification

## Purpose

Let a parent session inspect the child sessions it can still continue: which children exist on the active branch, what model and context each holds, and a read-only chronological transcript of what each child did.

## Requirements

### Requirement: Child list scope follows the active parent branch
The Child Sessions tab SHALL list exactly the child sessions of the current parent session that have a resumable interaction on the active parent branch. A child is resumable when the parent branch holds a spawn interaction for it that recorded a completion checkpoint. Each child SHALL appear once.

#### Scenario: Children spawned on the active branch are listed
- **WHEN** the active parent branch contains completed spawn interactions for children A and B
- **THEN** the tab lists A and B once each

#### Scenario: Child reachable only from an abandoned branch is hidden
- **WHEN** child C was spawned only on a parent branch that is no longer active
- **THEN** C is not listed

#### Scenario: Children of other parent sessions are hidden
- **WHEN** child sessions exist for another parent session in the same working directory
- **THEN** none of them are listed

#### Scenario: Interaction without a checkpoint is ignored
- **WHEN** a child's only interaction on the active branch failed before recording a completion checkpoint
- **THEN** that child is not listed

#### Scenario: No reachable children
- **WHEN** the active parent branch has no resumable child interactions
- **THEN** the tab shows an empty-state message and offers no transcript action

### Requirement: Child list ordered by last use on the active branch
The list SHALL be ordered from most recently used to least recently used. A child's last-used time is the time its resumable checkpoint on the active parent branch was recorded. Activity on abandoned branches SHALL NOT affect it.

#### Scenario: Most recent first
- **WHEN** child A's resumable checkpoint was recorded after child B's
- **THEN** A is listed above B

#### Scenario: Abandoned-branch activity does not reorder
- **WHEN** child B received a newer interaction only on an abandoned parent branch
- **THEN** B's position is determined by its checkpoint on the active branch

### Requirement: Child list row content
Each row SHALL show in order: last-used timestamp and subagent type; session id; the additive skills line when present; a model line of dim `provider/model-id`, the thinking meter, and level; the shared context meter line; and the spend line. Model, level, and context SHALL reflect the latest assistant reply on the active path, and unavailable values SHALL show a placeholder.

#### Scenario: Row shows identity and model
- **WHEN** a listed child's latest assistant reply on its active path used provider `anthropic`, model `claude-sonnet-4-5` and thinking level `medium`
- **THEN** its row shows its timestamp, subagent type, session id, and a model line with `anthropic/claude-sonnet-4-5 ▮▮▮▯▯▯ medium`

#### Scenario: Unknown model metadata
- **WHEN** a child's active path contains no assistant reply
- **THEN** the row shows a placeholder for model and thinking level

#### Scenario: Context line precedes spend line
- **WHEN** a child has usage on its active path
- **THEN** the row shows `ctx ▰▰▱▱▱▱▱▱ 25% (500k)` on the line directly above the spend line

### Requirement: Child spend line
The spend line SHALL summarize usage over the child's active path only:
- input and output tokens
- cache read and write tokens, with the latest reply's cache hit rate
- total cost

It SHALL NOT include context occupancy, which is shown on the row's context line. Token counts SHALL be abbreviated: raw below 1,000, `k` below one million, `M` above. Zero-valued segments MAY be omitted.

#### Scenario: Abbreviated token counts
- **WHEN** a child's active path used 12,400 input and 3,412 output tokens
- **THEN** the spend line shows them as `12k` and `3.4k`

#### Scenario: Usage counted on the active path only
- **WHEN** a child file also contains turns that lie outside its active path
- **THEN** those turns' tokens and cost are excluded from the spend line

#### Scenario: Context usage colored by pressure
- **WHEN** the context line's raw occupancy is above 20% and at most 50%, or above 50%
- **THEN** its meter is shown in the warning color, or the error color respectively, and success at or below 20%

#### Scenario: Spend line has no context
- **WHEN** a child with known context occupancy is listed
- **THEN** its spend line contains no context percentage or window

#### Scenario: Unknown context window
- **WHEN** the child's model is not known to the model registry or has no usage yet
- **THEN** the context line shows `?` and the spend line still renders

### Requirement: Child transcript of the active path
Confirming a row SHALL open a transcript of that child as one chronological list. It SHALL cover the child's active path from session start to its resumable checkpoint on the active parent branch, in the order recorded. Entries after that checkpoint and entries on other child branches SHALL NOT appear.

#### Scenario: Transcript follows the resumable checkpoint
- **WHEN** a child file continues past the checkpoint that the active parent branch resumes from
- **THEN** the transcript ends at that checkpoint

#### Scenario: Multiple interactions in order
- **WHEN** a child was spawned and later continued on the active parent branch
- **THEN** both parent prompts and their resulting activity appear in recorded order

#### Scenario: Returning to the list
- **WHEN** the user dismisses the transcript
- **THEN** the Child Sessions list is shown again with its previous selection

### Requirement: Transcript item types
The transcript SHALL render each item with a timestamp and kind label. Kinds:
- parent prompts
- assistant text
- assistant thinking
- tool calls, with tool name and formatted arguments
- tool results, with tool name, output text and a visible error marker on failure
- compaction and branch summaries

Assistant content SHALL keep its original block order. Internal subagent identity markers SHALL NOT be shown.

#### Scenario: Tool call and result pairing is readable
- **WHEN** an assistant reply issues a tool call that later returns an error
- **THEN** the transcript shows the call with its arguments followed by the result marked as an error

#### Scenario: Identity marker hidden
- **WHEN** the child session contains its subagent identity entry
- **THEN** no transcript item is rendered for it

#### Scenario: Compaction shown as a summary
- **WHEN** the child's active path contains a compaction
- **THEN** the transcript shows a summary item at that point, along with the items recorded before it

### Requirement: Transcript truncation and full preview
Transcript items whose body exceeds the space available SHALL be truncated with an indicator of the hidden line count. Confirming a truncated item SHALL open a full scrollable preview of it, with text search and copy. Dismissing the preview SHALL return to the transcript at the same item.

#### Scenario: Long tool output truncated
- **WHEN** a tool result's output exceeds the visible excerpt
- **THEN** the item shows an excerpt and a hidden-line count

#### Scenario: Open full preview
- **WHEN** the user confirms a truncated item
- **THEN** its full text opens in a searchable preview, and dismissal returns to the transcript

### Requirement: Child session view is read-only and snapshot-based
Opening the tab, listing children, and viewing transcripts SHALL NOT modify parent session files, child session files, or the child session index. The view SHALL reflect state when loaded, and an in-flight spawn interaction SHALL NOT appear until its result is recorded on the parent branch.

#### Scenario: Viewing writes nothing
- **WHEN** the user opens the tab and views several transcripts
- **THEN** no session file or index file is created or modified

#### Scenario: Missing or unreadable child file
- **WHEN** a reachable child's session file is missing or cannot be parsed
- **THEN** that child is listed with an unavailable indicator and its transcript shows an error message instead of failing the modal

### Requirement: Child list row shows additive granted skills
When a child's latest resumable interaction on the active parent branch recorded orchestrator-granted skills that its definition does not already declare, its row SHALL show a line directly beneath the child session id reading `+ skills · [<names>]`, styled like the batch row's granted-skills line. The line SHALL list only those additive skills and SHALL be omitted when there are none.

#### Scenario: Row shows additive skills under the session id
- **WHEN** a listed child's latest resumable interaction on the active branch was granted skills `a` and `b` that its definition does not declare
- **THEN** its row shows `+ skills · [a, b]` on the line directly beneath its session id

#### Scenario: No additive skills
- **WHEN** a listed child has no granted skills, or every granted skill is already declared by its definition
- **THEN** its row shows no `+ skills` line

#### Scenario: Grants from an abandoned branch are not shown
- **WHEN** a child was granted a skill only in an interaction on a parent branch that is no longer active
- **THEN** that skill is not shown in the child's row

#### Scenario: Unavailable child still shows its grants
- **WHEN** a listed child's session file cannot be read and its latest interaction recorded additive skills
- **THEN** the row is marked unavailable and still shows its `+ skills` line

#### Scenario: Skill names cannot corrupt the row
- **WHEN** a granted skill name contains control characters or the line exceeds the available width
- **THEN** the names are sanitized and the line is width-bounded like other row lines

### Requirement: Child snapshots load lazily in one pass
Child snapshots SHALL load when the Child sessions tab is first activated, once per modal opening. List, transcript, and continuation targets SHALL come from one pass over the active parent branch recording each child's latest usable interaction.

#### Scenario: Snapshots load on first activation only
- **WHEN** the modal opens on the Presets tab
- **THEN** no child session file is read until the Child sessions tab is activated, and switching away and back reads nothing again

#### Scenario: Single branch pass
- **WHEN** the parent branch holds interactions for many children
- **THEN** list, transcript, and continuation use the same latest usable interaction per child from one pass

#### Scenario: Many sessions stay responsive
- **WHEN** more than 20 children are listed
- **THEN** only rows visible in the modal are rendered
