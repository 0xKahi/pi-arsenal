# Proposal

## Why

Each new council member splits the most recently spawned pane at 50%, so the panes halve one after another. With three or more members, the first member keeps half of the floating layer (or of the right-hand column in default layout) while later members get smaller and smaller slices. Members should share the council area equally.

## What Changes

- After a member pane is spawned, the council rebalances the spawned member panes so each live member gets an equal share along the layout's stacking axis.
- After a member leaves (kick, self-leave, or disconnect), the remaining live member panes are rebalanced the same way.
- Applies to both `councilLayout.layout` modes: `"float"` (Rex floating layer) and `"default"` (right-hand stack), under both Rex and tmux.
- The caller pane's own size is never changed; only borders between council member panes move.
- Rebalancing is best-effort: failures never fail a spawn or kick, and manual border adjustments are simply overwritten on the next rebalance.

## Capabilities

### New Capabilities

_None._

### Modified Capabilities

- `p2p-council-agent-management`: adds a requirement that spawned council member panes share the council area equally after members are added or removed.

## Impact

- `src/extensions/p2p-council/terminal-mux.ts`: new rebalance operation (Rex `session.resize_pane`, tmux `select-layout -E`).
- `src/extensions/p2p-council/state/pi-member-spawner.ts`: trigger rebalance after spawn and after `forgetPane`, serialized with the spawn queue.
- `src/extensions/p2p-council/state/external-member-manager.ts`: trigger rebalance after external member spawn.
- `src/extensions/p2p-council/p2p-council-state.ts`: widen the `terminalMux` dependency type.
- Tests under `test/extensions/p2p-council/` for the terminal mux and spawner.
