## Purpose

Defines the always-visible connection status box: a compact bordered widget showing council members, their models, and context usage while the session is connected to a council.

## Requirements

### Requirement: Status box visibility tied to connection

The system SHALL render a p2p-council status box only while the Pi process is connected to a council and the current runtime is enabled, and SHALL remove it entirely when the process disconnects or the feature becomes disabled. The box SHALL be rendered via the extension widget mechanism with below-editor placement and SHALL NOT replace or modify the footer, so custom footer renderings from other plugins are unaffected. After an enabled extension runtime replaces another runtime in the same connected Pi process, the replacement runtime SHALL immediately restore the status box from the preserved connection state.

#### Scenario: Appears on connect
- **WHEN** the session connects to a council
- **THEN** the status box appears below the editor without altering the footer

#### Scenario: Disappears on disconnect
- **WHEN** the Pi process disconnects from its council (including council dissolution)
- **THEN** the status box is removed and no residual widget content remains

#### Scenario: Coexists with a custom footer
- **WHEN** another plugin has installed a custom footer and the session connects to a council
- **THEN** the custom footer continues to render unchanged with the status box shown above it

#### Scenario: Restored after runtime replacement
- **WHEN** an enabled replacement TUI runtime binds to an existing connected process-scoped p2p service
- **THEN** the status box immediately shows the preserved council and roster without requiring the user to reconnect

### Requirement: Status box content and format

The widget SHALL frame the connected council's name and singular or plural member count around one row per member excluding peekers. Rows SHALL align by display width and show status, harness icon or colored fallback badge, agent name, canonical model ID and a responsive Spawn-style context meter when reported. The layout SHALL adapt to width and update on council state changes.

#### Scenario: Text fallback palette
- **WHEN** harness badges replace icons
- **THEN** the widget uses `[pi]` with `[` `#4D9ABF`, `p` `#F09082`, `i` `#F1BE58`, `]` `#4D9ABF`; `[claude]` with `#D97757`; `[gemini]` with the eight-stop Antigravity (`agy`) icon gradient `#67B9F4`, `#67B9F4`, `#6DC694`, `#9EC345`, `#DBB131`, `#F2922E`, `#F0583B`, `#8373B0` mapped in order to `[`, `g`, `e`, `m`, `i`, `n`, `i`, `]`; `[codex]` with `#10B981`

#### Scenario: Field priorities
- **WHEN** the terminal cannot fit all fields
- **THEN** gaps shrink and text truncates with an ellipsis, prioritizing status, harness identity, agent name and numeric context percentage

#### Scenario: Rendering members
- **WHEN** the session is connected to a council with multiple members (including `pi`, `claude`, `gemini`, and `codex`) and enough terminal width for their complete fields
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
- **WHEN** Pi, Claude, Gemini and Codex appear with icons ready
- **THEN** rows show the Pi, Claude Code, Antigravity and Codex logos respectively without duplicate badges, distortion or misaligned names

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

#### Scenario: Codex asset and fallback
- **WHEN** a Codex row can display a ready image
- **THEN** it uses the same 36x36 white knot on an emerald rounded badge as pi-qol, independent of theme
- **AND** when graphics are unavailable it renders [codex] in #10B981 with color enabled or plain text otherwise

### Requirement: Widget member kick controls

The widget SHALL show a trailing aligned `kick` label for each member except the current Pi when it fits. Eligible targets SHALL have underlined `warning` text. Other targets SHALL have dim, underlined, inactive text. Eligibility SHALL require available council management and the current member in the target's spawn lineage.

#### Scenario: Mixed permissions
- **WHEN** the roster includes self, a spawned descendant and a manually joined peer with management available
- **THEN** self has no action, the descendant has an enabled label and the manual peer has a disabled label

#### Scenario: Narrow widget
- **WHEN** the full action cannot fit alongside the priority roster fields
- **THEN** the widget omits the action column and its click targets rather than clipping labels or overflowing

### Requirement: Widget kick pointer interaction

A primary click on an enabled label SHALL open the shared inline kick confirmation for that member without initiating removal. Where hover events are available, the enabled label SHALL change to underlined `accent` on pointer motion over the label and return to `warning` immediately on observed movement off the label or after 750 ms without motion.

#### Scenario: Click without motion reporting
- **WHEN** the terminal reports a click on an enabled label but no hover events
- **THEN** the confirmation opens for the displayed member without requiring prior hover

#### Scenario: Pointer moves between rows
- **WHEN** the pointer moves from an enabled label to a disabled one with motion reporting
- **THEN** the enabled label returns to warning and the disabled label remains dim

#### Scenario: Inactive areas
- **WHEN** a click lands on a disabled label, elsewhere in the row or on a modal covering the widget
- **THEN** no widget confirmation opens and no kick is sent

#### Scenario: Layout changes
- **WHEN** roster order or terminal width changes
- **THEN** only the currently displayed enabled labels respond, each for its current member
