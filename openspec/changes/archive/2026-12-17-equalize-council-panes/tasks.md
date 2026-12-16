# Tasks

## 1. Terminal mux equalize operation

- [x] 1.1 Quick-check that `rex api call -s <blockId> session.resize_pane '{"direction":"horizontal","before_block_id":..,"after_block_id":..,"ratio":0.25}'` resizes a border inside a floating layer with no `session_id` in the payload, and note the invocation in a code comment
- [x] 1.2 Add a `stackDirection` helper in `src/extensions/p2p-council/terminal-mux.ts` and use it in `computeSplitTarget`; verify existing `test/extensions/p2p-council/terminal-mux.test.ts` passes unchanged
- [x] 1.3 Implement `TerminalMux.equalizePanes({ mux, paneIds, direction })`: Rex runs `session.resize_pane` per adjacent pair with ratio `1/(n-i)` and continues past a rejected pair; tmux reads heights with one `list-panes` call and runs `resize-pane -t <m[i]> -y <h_i>` for `i = 0..n-2` (remainder rows to the first members, skip when total < n); no-op below 2 panes. Add terminal-mux tests asserting exact commands/ratios/heights for n=2,3,4 in both Rex directions, tmux height math including remainders, per-pair Rex failure continuing, and the 0/1-pane no-op

## 2. Spawner rebalance scheduling

- [x] 2.1 In `state/pi-member-spawner.ts`: extract `livePaneIds(mux)` from `computeSpawnTarget`; add coalesced, queued, fire-and-forget, error-swallowing `scheduleRebalance(mux)` that clears its pending flag when the job starts; add `holdRebalance(mux, fn, { flush })`. Widen the `terminalMux` dep type in `p2p-council-state.ts` and stub `equalizePanes` in test fakes; verify the project typecheck passes
- [x] 2.2 Trigger rebalances from `recordPane(name, pane, { rebalance = true })` and from `forgetPane` when a pane is removed; pass `rebalance: false` from external `restore()` through `storeExternalMember`. Add tests in `test/extensions/p2p-council/pi-member-spawner.test.ts` covering: rebalance after Pi spawn includes the new pane in spawn order, rebalance after external spawn, a batch add rebalancing once, a request arriving during an in-flight rebalance not being dropped, removal excluding the removed pane, restore not rebalancing, and a rejecting `equalizePanes` not failing spawn or kick
- [x] 2.3 Wrap failed-spawn cleanup in `holdRebalance(..., { flush: true })` (Pi `pi-member-spawner.ts` finally block; external `external-member-manager.ts` finally block around `removeExternalMember` + `closePane`) and `ExternalMemberManager.reset()` in `holdRebalance(..., { flush: false })`. Add tests asserting `equalizePanes` runs only after `closePane` resolves for failed Pi and external spawns, and is not called during `reset()`
- [x] 2.4 If the p2p council docs/README describe pane layout, add equal member sizing and note that manual resizes are overwritten; verify by reading the updated section

## 3. Integration check

- [x] 3.1 Run the full test suite and typecheck and verify both pass
- [x] 3.2 Manually in Rex with float layout (vertical and horizontal) and default layout: add 4 members, kick one, and verify equal ratios each time via `rex api call session.view`
- [x] 3.3 Manually in tmux default layout: resize the caller to ~70% width, add 2, 3, then 4 members, kick one, and verify member heights are equal (within one row) and the caller width is unchanged via `tmux list-panes -F '#{pane_id} #{pane_width}x#{pane_height}'`
