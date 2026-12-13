# Design

## Context

See `proposal.md` for motivation and scope.

Currently:
- `src/schemas/p2p-council.config.schema.ts` defines `P2pCouncilConfigSchema` (`enabled`, `layout`, `externalHarnesses`, `variants`) and `P2pCouncilConfigPartialSchema`. `src/config/config-loader.ts` shallow-merges `p2p_council` and nested-merges `variants`.
- `src/extensions/p2p-council/terminal-mux.ts` owns all multiplexer execution (`detectTerminalMux`, `computeSplitTarget`, `splitPane`, `sendText`, `closePane`, `isPaneAlive`).
- `src/extensions/p2p-council/state/pi-member-spawner.ts` tracks live spawned panes in split order (`spawnedPanes: Map<string, DetectedMux>`), serializes spawns via `spawnQueue`, and exposes `computeSpawnTarget(mux)`. Both Pi spawns (`pi-member-spawner.ts`) and external Claude/Gemini spawns (`external-member-manager.ts`) call `computeSpawnTarget` followed by `terminalMux.splitPane`.
- `P2pCouncilState` already receives `deps.getConfig?: () => P2pCouncilConfig`.

## Goals / Non-Goals

**Goals:**
- Support `p2p_council.councilLayout` config with validation, defaults, nested global/project merging, and regenerated JSON schema.
- Spawn the first council member in a centered Rex floating layer via `session.new_layer` when `councilLayout.layout === 'float'` on `rex`, without stealing focus.
- Split subsequent council members inside that same floating layer via `rex split -b <lastLivePaneId>` using tmux-style split orientation (`vertical` -> `right`, `horizontal` -> `below`), without stealing focus.
- Preserve compatibility with minimized floating layers, host failover (`restorePanes`), and existing `terminalMux` test mocks.
- Degrade cleanly to `"default"` tiled layout on `tmux`.

**Non-Goals:**
- Custom floating layer `(x, y)` coordinates or per-member separate floating layers.
- Rebalancing split ratios across 3+ panes (standard 50/50 split of the last pane matches existing tiled behavior).
- Floating-pane emulation in `tmux`.
- Interactive TUI settings editor controls for `councilLayout`.

## Decisions

### 1. Create the floating layer atomically via `rex api call -s <callerPaneId> session.new_layer`
- **Choice**: For the first member under `rex` + `councilLayout.layout === 'float'`, resolve the caller's `window_id` via `rex block inspect <callerPaneId> --json` (best-effort; omit `window_id` if unavailable), compute centered bounds `[x, y, width, height]`, and invoke:
  ```
  rex api call -s <callerPaneId> session.new_layer <jsonPayload>
  ```
  with `bounds`, optional `window_id`, `focus: false`, and:
  ```json
  {
    "layout": {
      "block": {
        "flavor": "com.superlogical.terminal.shell",
        "options": { "command": [...], "cwd": "...", "env": { ... } }
      }
    }
  }
  ```
  Parse `block_ids[0]` from the JSON stdout as the spawned `paneId`.
- **Why**: `session.new_layer` creates the floating layer and terminal block in one atomic server operation without briefly mutating the tiled layout, supports native `command`, `cwd`, `env`, and `focus: false`, and returns `block_ids[0]` in the same shape as `rex split`. Passing `window_id` guarantees the floating layer opens in Pi's tab even if the user switched tabs.
- **Alternative considered**: Running `rex split` followed by `session.float_block`. Rejected because it briefly resizes the tiled layout and adds a two-step partial-failure surface.

### 2. Split subsequent members inside the floating layer using existing `rex split -b <lastLivePaneId>`
- **Choice**: Once at least one live spawned pane exists (`liveSpawnedPaneIds.length > 0`), reuse `rex split -b <lastLivePaneId> --split=<right|below> --focus=false`.
- **Why**: Rex splits anchor to the target block inside its containing layer (even when that floating layer is minimized). Reusing `spawnedPanes` requires no `layer_id` persistence, no protocol or host-failover snapshot changes, and automatically recreates a fresh floating layer if all floating panes close.
- **Orientation mapping (tmux-style)**:
  - `float.layout === 'vertical'` -> `direction: 'right'` (vertical divider, side-by-side)
  - `float.layout === 'horizontal'` -> `direction: 'below'` (horizontal divider, stacked)

### 3. Unified `SpawnTarget` return shape on `TerminalMux`
- **Choice**: Extend `computeSplitTarget` to accept optional `mux?: MuxType` and `councilLayout?: P2pCouncilLayoutConfig`, returning:
  - `{ mode: 'float'; callerPaneId: string; bounds: [number, number, number, number] }` when `mux === 'rex'`, `councilLayout?.layout === 'float'`, and `liveSpawnedPaneIds.length === 0`.
  - `{ targetPaneId: string; direction: SplitDirection }` (with optional `mode?: 'split'`) otherwise.
  Extend `splitPane` to accept either the split target fields or the float target fields.
- **Why**: Both `PiMemberSpawner` and `ExternalMemberManager` already spread `const split = await computeSpawnTarget(mux)` into `terminalMux.splitPane({ ...split, ... })`. Keeping a single method preserves the `P2pCouncilStateDeps['terminalMux']` interface and avoids breaking existing test mocks.

### 4. Config schema & nested merging
- **Choice**:
  - Define `P2pCouncilFloatLayoutSchema` (`width`, `height`: `z.number().gt(0).lte(1).default(0.7)`; `layout`: `z.enum(['vertical', 'horizontal']).default('vertical')`) and `P2pCouncilLayoutSchema` (`layout`: `z.enum(['default', 'float']).default('default')`; `float`: `P2pCouncilFloatLayoutSchema.default(...)`), plus matching `*PartialSchema` without defaults.
  - Add `councilLayout` to `P2pCouncilConfigSchema`, `P2pCouncilConfigPartialSchema`, and the `p2p_council` default literal in `src/schemas/config.schema.ts`.
  - Update `ConfigLoader.mergeConfig` to merge `councilLayout` and `councilLayout.float` nestedly so a project config can override a single float property without clobbering global settings.
  - Pass `() => deps.getConfig?.().councilLayout` from `P2pCouncilState` to `PiMemberSpawner`.

## Risks / Trade-offs

- **Floating-point bounds precision** -> Clamp/round `x = Math.max(0, (1 - width) / 2)` and `y = Math.max(0, (1 - height) / 2)` so `x + width <= 1` and `y + height <= 1` never fails Rex's bounds validation.
- **Caller `window_id` lookup failure** -> If `rex block inspect <callerPaneId> --json` fails or omits `window_id`, omit `window_id` from `session.new_layer` so Rex falls back to the active window instead of aborting the spawn.
- **Older Rex server lacking `session.new_layer`** -> The `rex api call` error propagates as a per-member spawn failure without crashing the batch or council.
- **Arg length for `rex api call` JSON payload** -> Spawn commands are short CLI invocations (Pi/Claude/Gemini flags), well within OS argv limits; passing JSON as an argument keeps `MuxCommandRunner` (`execFile` with no stdin plumbing) simple and easy to unit test.
