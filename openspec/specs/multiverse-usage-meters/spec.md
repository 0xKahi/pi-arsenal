# multiverse-usage-meters Specification

## Purpose

TBD - Created by archiving change improve-multiverse-runtime-and-ui. Update Purpose after archive.

## Requirements

### Requirement: Context meter
Every surface showing a child's context occupancy SHALL render the same eight-segment meter with a percentage and the window in parentheses. Filled segments SHALL be proportional to the percentage, and any positive percentage SHALL fill at least one segment. Unknown occupancy SHALL show `?` and SHALL NOT read as zero.

#### Scenario: Typical occupancy
- **WHEN** a child occupies 125,000 tokens of a 500,000-token window
- **THEN** the meter reads `ctx ▰▰▱▱▱▱▱▱ 25% (500k)` with two filled segments

### Requirement: Context meter formatting and color
The percentage SHALL show at most one decimal with a trailing `.0` removed, and the window SHALL use compact units. Only the filled segments SHALL be colored; the `ctx` label, empty segments, and percentage SHALL be dim, and the window muted.

#### Scenario: Tiny positive usage still visible
- **WHEN** occupancy is 0.4% of the window
- **THEN** at least one segment is filled and the percentage reads `0.4%`

#### Scenario: Whole percentages drop the decimal
- **WHEN** occupancy is exactly 25.0% of a 1,000,000-token window
- **THEN** the meter shows `25%` and `(1.0M)`

#### Scenario: Color thresholds use the raw percentage
- **WHEN** occupancy is 20%, 20.04%, 50%, and 50.4%
- **THEN** the filled segments are success, warning, warning, and error respectively

#### Scenario: Only filled segments are colored
- **WHEN** a meter is rendered at any occupancy
- **THEN** the percentage, label, and empty segments use the dim style regardless of pressure

#### Scenario: Unknown occupancy
- **WHEN** the occupancy or window is unknown
- **THEN** the meter shows `?` and no value that could be read as zero usage

### Requirement: Thinking meter
Every surface showing a model's thinking level SHALL render a six-segment meter followed by the level name, with 0 filled for `off` and 1 through 6 for `minimal` through `max`. Filled segments SHALL use the matching Pi theme thinking color and fall back to dim when that color is unavailable.

#### Scenario: Medium level
- **WHEN** a model `gpt-6.1-sol` from provider `openai-codex` runs at `medium`
- **THEN** the meter reads `gpt-6.1-sol ▮▮▮▯▯▯ medium (openai-codex)`

#### Scenario: Styling
- **WHEN** a thinking meter is rendered
- **THEN** empty segments, the model id, and the level are dim and the provider follows in muted parentheses, except on the child sessions tab where provider and model are both dim

#### Scenario: Missing theme color
- **WHEN** the theme has no color for the level
- **THEN** filled segments render dim and rendering does not fail

#### Scenario: Off level
- **WHEN** the thinking level is `off`
- **THEN** no segment is filled

#### Scenario: Maximum level
- **WHEN** the thinking level is `max`
- **THEN** all six segments are filled using the max thinking color

#### Scenario: Theme and width safety
- **WHEN** the theme changes or the available width shrinks
- **THEN** colors follow the new theme and the line is truncated to width without splitting escape sequences
