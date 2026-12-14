# Spec Delta

## MODIFIED Requirements

### Requirement: Status box content and format

The widget SHALL frame the connected council's name and singular or plural member count around one row per member excluding peekers. Rows SHALL align by display width and show status, harness icon or colored fallback badge, agent name, canonical model ID and a responsive Spawn-style context meter when reported. The layout SHALL adapt to width and update on council state changes.

#### Scenario: Text fallback palette
- **WHEN** harness badges replace icons
- **THEN** the widget uses `[pi]` with `[` `#4D9ABF`, `p` `#F09082`, `i` `#F1BE58`, `]` `#4D9ABF`; `[claude]` with `#D97757`; `[gemini]` with the eight-stop Antigravity (`agy`) icon gradient `#67B9F4`, `#67B9F4`, `#6DC694`, `#9EC345`, `#DBB131`, `#F2922E`, `#F0583B`, `#8373B0` mapped in order to `[`, `g`, `e`, `m`, `i`, `n`, `i`, `]`

#### Scenario: Field priorities
- **WHEN** the terminal cannot fit all fields
- **THEN** gaps shrink and text truncates with an ellipsis, prioritizing status, harness identity, agent name and numeric context percentage

#### Scenario: Rendering members
- **WHEN** the session is connected to a council with multiple members (including `pi`, `claude`, and `gemini`) and enough terminal width for their complete fields
- **THEN** the widget shows one row per member with aligned status, harness icon or colored fallback badge, name, model-ID, and context columns, full-width horizontal borders, no vertical row borders, and the member count in the bottom border

#### Scenario: Wide terminal uses bounded spacing
- **WHEN** the terminal becomes substantially wider than the complete preferred member-row content
- **THEN** the horizontal borders expand to the available widget width while inter-field gaps stop growing at their configured maximum

#### Scenario: Narrow terminal degrades without overflow
- **WHEN** the available widget width cannot fit the preferred row layout
- **THEN** the widget reduces spacing, compacts the context meter, and truncates lower-priority text as needed, and every rendered line remains within the available width

#### Scenario: Live updates
- **WHEN** a member's model or context usage changes or a member joins or leaves the council
- **THEN** the box re-renders through the existing state-update lifecycle with aligned current values and the updated count

## ADDED Requirements

### Requirement: Context meter in member rows
With sufficient space the widget SHALL match Spawn's eight segments, pressure colors, percentage precision and compact window size, except the percentage SHALL retain Council's shiny cyan at all widths. As space shrinks it SHALL omit the window, then the ctx label, then the bar before dropping the percentage. Unknown usage SHALL NOT appear as zero.

#### Scenario: Known usage
- **WHEN** a member reports 125000 tokens in a 500000-token window at full width
- **THEN** the meter reads `ctx ▰▰▱▱▱▱▱▱ 25% (500k)` with two pressure-colored segments and cyan `25%`

#### Scenario: Compact display
- **WHEN** only the percentage fits the context column
- **THEN** the cyan percentage remains visible without a partial bar

#### Scenario: Missing usage
- **WHEN** a snapshot has unknown tokens or an invalid window
- **THEN** it shows `ctx ?` at full width and `?` when compacted to the value alone

#### Scenario: Mixed usage on narrow rows
- **WHEN** the roster contains known and unknown usage and the window and label no longer fit
- **THEN** all rows use the same context column, unknown usage reads `?`, and the meter contracts to percentage only before model truncation

#### Scenario: No snapshot
- **WHEN** a member reports no context snapshot
- **THEN** its context field stays blank

### Requirement: Harness image presentation
The widget SHALL lazily load only visible harness icons when Kitty graphics are supported and space permits. A ready icon SHALL replace the badge in a two-column, one-row slot. Otherwise the widget SHALL use the colored text fallback. Images SHALL NOT persist in removed or reassigned rows.

#### Scenario: Supported terminal
- **WHEN** Pi, Claude and Gemini appear with icons ready
- **THEN** rows show the Pi, Claude Code and Antigravity logos respectively without duplicate badges, distortion or misaligned names

#### Scenario: Independent icons on repeated harnesses
- **WHEN** two members use the same harness and one row updates or disappears
- **THEN** the remaining icon stays visible in its own two-column slot and the text columns remain aligned

#### Scenario: Overlay shares widget rows
- **WHEN** a centered overlay spans widget rows, including rows whose icons sit outside the overlay's horizontal bounds
- **THEN** all overlay rows remain readable from the first frame and closing it restores the current roster without missing or stale icons

#### Scenario: Unsupported terminal
- **WHEN** Kitty graphics are unavailable
- **THEN** no icon is loaded or emitted and the widget uses colored badges

#### Scenario: Pending or failed asset
- **WHEN** an icon is loading or fails to load
- **THEN** the badge remains usable and a successful completion updates the visible widget without requiring a roster change

#### Scenario: Widget changes during loading
- **WHEN** a member leaves, rows reorder, the terminal shrinks or the widget is disposed
- **THEN** obsolete placements disappear and late loads cannot restore stale icons
