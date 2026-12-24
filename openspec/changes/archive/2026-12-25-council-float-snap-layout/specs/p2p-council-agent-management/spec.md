# Spec Delta

## ADDED Requirements

### Requirement: Snapped Rex council layer

In Rex with `councilLayout.layout` set to `float`, the `councilLayout.float.layout` presets `snap-left` and `snap-right` SHALL open the first live spawned member in a new floating layer in the caller's window without taking focus or resizing tiled panes. The layer SHALL span 40% of window width, start at the top, and leave one terminal column on the selected side and 1.3 rows at the bottom. Centered float settings SHALL NOT affect these presets.

#### Scenario: Left preset
- **WHEN** the first member opens with `snap-left` from a full-window 200-column, 50-row terminal
- **THEN** the normalized layer bounds are [0.005, 0, 0.4, 0.974] and the caller keeps focus

#### Scenario: Right preset from a split caller
- **WHEN** the first member opens with `snap-right` from a 100-column, 25-row pane occupying half the window width and half its height
- **THEN** the normalized layer bounds are [0.595, 0, 0.4, 0.974] and the tiled layout is unchanged

#### Scenario: Unavailable or unusable measurements
- **WHEN** the caller's geometry or terminal size cannot yield valid in-window bounds
- **THEN** the layer opens with a side margin of 0.005 and bottom margin of 0.015 in window fractions on the selected side

#### Scenario: Snapped layer recreation
- **WHEN** all spawned panes close and a member is added again
- **THEN** a fresh layer opens on the configured side using current measurements

#### Scenario: Tmux retains tiled behavior
- **WHEN** either preset is selected in tmux
- **THEN** the first member splits right of the caller and subsequent members split below the last live member

### Requirement: Snapped council stacking

With either snap preset in Rex, subsequent members SHALL split below the most recently spawned live member in the same layer without taking focus, regardless of configured float dimensions. Live member panes SHALL share the layer height equally after additions and removals, including failed-spawn cleanup. Rebalancing SHALL be best-effort and SHALL NOT resize the caller.

#### Scenario: Fixed stacking with custom dimensions
- **WHEN** three members join a snapped council with configured float width 0.8 and height 0.6
- **THEN** the members appear top to bottom in spawn order, each occupying the full layer width and one third of its height

#### Scenario: Member leaves
- **WHEN** the middle member of a three-member snapped layer leaves
- **THEN** the remaining two panes each occupy half the layer height without changing focus
