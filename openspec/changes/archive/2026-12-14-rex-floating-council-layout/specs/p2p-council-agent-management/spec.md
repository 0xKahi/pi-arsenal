# Spec Delta

## MODIFIED Requirements

### Requirement: Terminal multiplexer pane layout

Spawning council members SHALL require an active `rex` (`$REX_BLOCK`) or `tmux` (`$TMUX`) environment. Under the default pane layout (or on `tmux` regardless of `councilLayout.layout`), the first spawned member in a council SHALL open in a vertical split to the right of the caller pane, and each subsequent spawned member SHALL open in a horizontal split below the most recently spawned live council pane. Multiplexer commands SHALL have bounded execution times.

#### Scenario: First member splits vertically right
- **WHEN** a council has no live spawned panes, `councilLayout.layout` is `"default"`, and an agent adds `agent1`
- **THEN** `agent1` opens in a vertical split to the right of the caller pane

#### Scenario: Subsequent members stack horizontally on the right
- **WHEN** `councilLayout.layout` is `"default"`, `agent1` is already running in a spawned right-hand pane, and any council agent adds `agent2`, then `agent3`
- **THEN** `agent2` opens in a horizontal split below `agent1`, and `agent3` opens in a horizontal split below `agent2`

#### Scenario: Fallback after last spawned pane closes
- **WHEN** `agent2` is kicked or closed leaving `agent1` alive, and an agent adds `agent3`
- **THEN** `agent3` opens in a split from `agent1` using the active layout's subsequent-member split direction

#### Scenario: Tmux falls back to default tiled layout
- **WHEN** running in `tmux` with `councilLayout.layout` set to `"float"` and an agent adds `agent1` followed by `agent2`
- **THEN** `agent1` splits to the right of the caller pane and `agent2` splits below `agent1`, matching `"default"` layout

## ADDED Requirements

### Requirement: Rex floating layer pane layout

Under `rex` when `p2p_council.councilLayout.layout` is `"float"`, the first spawned member SHALL open in a new centered floating layer in the caller's window using `float.width` and `float.height` without stealing focus. Each subsequent spawned member SHALL split inside that floating layer from the most recently spawned live council pane without stealing focus (`right` for `"vertical"`, `below` for `"horizontal"`).

#### Scenario: First member in Rex opens a centered floating layer
- **WHEN** running in `rex`, `councilLayout` is `{ layout: "float", float: { width: 0.7, height: 0.7, layout: "vertical" } }`, the council has no live spawned panes, and an agent adds `agent1`
- **THEN** `agent1` opens in a new Rex floating layer in the caller's window with centered bounds `[0.15, 0.15, 0.7, 0.7]` and `focus: false`

#### Scenario: Subsequent members split inside the Rex floating layer
- **WHEN** running in `rex` with `councilLayout.layout` set to `"float"` and `agent1` is live in the floating layer, and an agent adds `agent2`
- **THEN** `agent2` splits to the right of `agent1` (`--split=right`, `--focus=false`) when `float.layout` is `"vertical"`, or below `agent1` (`--split=below`, `--focus=false`) when `float.layout` is `"horizontal"`

#### Scenario: Floating layer recreates after all floating members close
- **WHEN** running in `rex` with `councilLayout.layout` set to `"float"`, all previously spawned council panes have closed, and an agent adds a new member
- **THEN** the new member opens in a new centered Rex floating layer with the configured `float.width` and `float.height`

#### Scenario: Minimized floating layer remains usable
- **WHEN** running in `rex` with `councilLayout.layout` set to `"float"` and the user minimizes the floating layer while `agent1` is running
- **THEN** liveness checks, message delivery, kicking, and adding `agent2` continue to operate on that floating layer without stealing focus
