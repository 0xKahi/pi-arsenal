# Design

## Context

Council panes are created by `TerminalMux.computeSplitTarget` + `splitPane` (`src/extensions/p2p-council/terminal-mux.ts`). After the first member, every spawn splits the **last live spawned pane** at 50%, so the multiplexer tree is always a right/down-leaning chain:

```
float, n=4:   [m0 | [m1 | [m2 | m3]]]          shares 1/2, 1/4, 1/8, 1/8
default, n=3: [caller | [m0 / [m1 / m2]]]      column shares 1/2, 1/4, 1/4
```

`PiMemberSpawner` (`state/pi-member-spawner.ts`) tracks spawned panes in spawn order and serializes spawns through `spawnQueue`. Pi and external members are both spawned through `enqueueSpawn`. All departures (kick, self-leave, disconnect) go through `CouncilHost.announceRemovedMember`, which calls `panes.forgetPane(name)` (`state/council-host.ts:321`).

Rex offers `session.resize_pane { before_block_id, after_block_id, direction, ratio }`; `rex api call -s <blockId>` already injects `session_id` (the same way `splitPane` calls `session.new_layer`). tmux has no caller-safe equalize: `select-layout -E` climbs to the parent cell when the member column is already even and resets the caller pane to 50% width (reproduced on tmux 3.8a: caller 69 -> 50 columns).

## Goals / Non-Goals

**Goals:**
- Equal member shares after every spawn and every departure, in both layouts and both muxes.
- Never resize the caller pane; never steal focus; never fail add/kick because of a resize.

**Non-Goals:**
- Preserving manual border adjustments (they are overwritten on the next rebalance; least complex).
- Detecting user-initiated pane closes that bypass the council; those get fixed by the next spawn/departure rebalance.
- Changing where new panes are placed (split target logic stays as is).

## Decisions

### 1. Split-then-rebalance (option B) over wrapping the root split (option A)
Keep today's split placement and then fix ratios. Because the tree is a chain in spawn order, the border between `m[i]` and `m[i+1]` belongs to the split whose `before` is `m[i]` alone and whose `after` holds the remaining `n-i-1` panes. Setting its ratio to `1/(n-i)` for `i = 0..n-2` yields equal shares.

- Alternative A (anchor `session.new_split` on the layer's root split with ratio `n/(n+1)`) needs split IDs from `session.view`, replaces `rex split` with a raw API call, and cannot recover equality after a middle member leaves. Rejected.
- Removal keeps the chain shape: Rex/tmux collapse the removed leaf, and the next spawn still splits the last live pane.

### 2. One mux-level operation: `TerminalMux.equalizePanes({ mux, paneIds, direction })`
- `paneIds` are the live spawned member panes in spawn order; `direction` is the stacking axis (`right` -> Rex `horizontal`, `below` -> Rex `vertical`).
- **Rex:** for each adjacent pair run `rex api call -s <paneIds[0]> session.resize_pane '{"direction":..,"before_block_id":m[i],"after_block_id":m[i+1],"ratio":1/(n-i)}'`, mirroring how `splitPane` already calls `session.new_layer` with `-s <pane>`.
  Each pair is attempted independently; a rejected pair (e.g. the user moved a pane out of the chain) does not skip the remaining pairs.
- **tmux:** default layout is the only tmux layout, so members always stack vertically. Read heights once with `tmux list-panes -t <paneIds[0]> -F '#{pane_id} #{pane_height}'`, sum the member heights to `total`, then run `resize-pane -t <m[i]> -y <h_i>` for `i = 0..n-2` with `h_i = floor(total / n) + (i < total % n ? 1 : 0)`. Only heights change, so the caller's width cannot move; works on tmux < 3.1. Skip when `total < n`.
  - Rejected: `select-layout -E` (resizes the caller, see Context).
- No-op when fewer than 2 panes.
- `computeSplitTarget` already decides the stacking axis; expose a small helper (e.g. `stackDirection(mux, councilLayout)`) so both share one source of truth: float -> `right`/`below` per `float.layout`; default -> `below`.

### 3. Trigger via a coalesced, queued `PiMemberSpawner.scheduleRebalance(mux)`
- Chains a job onto `spawnQueue` so it never races a split. Fire-and-forget (not awaited) so calling it from inside a queued spawn does not deadlock; it runs right after the current spawn finishes. A batch `add` of `k` members therefore rebalances once at the end.
- Coalesce per mux: if a rebalance is already pending, do nothing. The job clears its pending flag **when it starts** (before reading live panes), not in `finally`, so a request that arrives while a rebalance is in flight schedules a fresh one instead of being dropped.
- The job reuses the live-pane filter from `computeSpawnTarget` (extract a shared `livePaneIds(mux)`), then calls `equalizePanes`. All errors are swallowed.
- Call sites:
  - Spawn: in `recordPane(name, pane, { rebalance = true })`. It is the single record point for Pi spawns and for external members (`storeExternalMember`). External `restore()` passes `rebalance: false` through `storeExternalMember`.
  - Departure: in `forgetPane` when a pane was actually removed, using that pane's mux.

### 4. Defer rebalancing while a pane is being closed
Failed-spawn cleanup forgets the pane **before** awaiting `closePane` (`pi-member-spawner.ts:154-155`; `external-member-manager.ts:372-373` via `removeExternalMember -> announceRemoved -> forgetPane`). Rebalancing at that moment would size around a pane that is about to disappear.

- Add `PiMemberSpawner.holdRebalance(mux, fn, { flush })`: while held, `scheduleRebalance(mux)` only marks the mux dirty. When `fn` settles, the hold is released; if dirty and `flush` is true, one rebalance is scheduled.
- Failed-spawn cleanup (Pi and external) wraps `forgetPane`/`removeExternalMember` **and** `await closePane` in a hold with `flush: true`, so the rebalance runs after the pane is gone. Forgetting the pane first is kept so concurrent spawns never split the dying pane.
- `ExternalMemberManager.reset()` (host stop/reset) wraps its removals in a hold with `flush: false`, so teardown does not queue pointless rebalances.
- A hold is used instead of threading a `rebalance` flag through `removeExternalMember -> announceRemoved -> announceRemovedMember -> forgetPane`, which would touch three layers for one cleanup path.

### 5. Dependency typing
Widen `P2pCouncilStateDeps['terminalMux']` (`p2p-council-state.ts:66`) to include `equalizePanes`. Test fakes that implement this `Pick` get a no-op stub.

## Risks / Trade-offs

- [A kicked/exited pane is still alive for a moment when the departure rebalance runs] -> The live filter uses `isPaneAlive`; kick awaits `closePane` before `announceRemovedMember`. For self-leave, any residue is fixed by the next rebalance.
- [Rex keeps a dead pane in the layout after its process exits] -> It is excluded from `paneIds` but still takes space, so shares are slightly off until it is closed. Acceptable; same as today.
- [tmux integer rows: shares can differ by one row] -> Remainder rows go to the first members; acceptable.
- [tmux `resize-pane -y` on a member constrained by other user splits may not reach the target] -> Best-effort; errors swallowed.
- [Manual resizes are lost] -> Accepted by decision; documented in the spec.
