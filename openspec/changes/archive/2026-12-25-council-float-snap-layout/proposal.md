# Proposal

## Why

Centered council floats cover the middle of the workspace. Rex users who prefer a side column currently have to reposition each new layer manually.

## What Changes

- Accept `snap-left` and `snap-right` as fixed `p2p_council.councilLayout.float.layout` presets when `councilLayout.layout` is `float`.
- Open a single 40%-wide Rex float on the selected side with the pane-manage margins, without moving tiled panes or taking focus.
- Always split below and share height equally, regardless of configured float dimensions.
- Preserve existing defaults, centered floats and tmux's tiled fallback.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `p2p-council-config`: Accept both presets globally and in trusted projects.
- `p2p-council-agent-management`: Create and maintain a snapped Rex member stack.

## Impact

Updates council configuration schemas, Rex pane targeting and layer creation, tests and user documentation. Uses the existing Rex CLI; no dotfiles dependency, protocol change or migration.
