## MODIFIED Requirements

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

### Requirement: Child session view is read-only and snapshot-based
Opening the tab, listing children, and viewing transcripts SHALL NOT modify parent session files, child session files, or the child session index. The view SHALL reflect state when loaded, and an in-flight spawn interaction SHALL NOT appear until its result is recorded on the parent branch.

#### Scenario: Viewing writes nothing
- **WHEN** the user opens the tab and views several transcripts
- **THEN** no session file or index file is created or modified

#### Scenario: Missing or unreadable child file
- **WHEN** a reachable child's session file is missing or cannot be parsed
- **THEN** that child is listed with an unavailable indicator and its transcript shows an error message instead of failing the modal

## ADDED Requirements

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
