# Proposal

## Why

Today `p2p_council` always tiles newly spawned council members into the main window (splitting right of the caller pane and stacking subsequent members below). When running inside Rex, users often want to keep their main Pi pane full-width and house all spawned council agents inside a single floating layer that can be moved, resized, or minimized without disturbing the tiled layout.

## What Changes

- Add an optional `p2p_council.councilLayout` configuration object:
  - `layout`: `"default" | "float"` (default `"default"`).
  - `float`:
    - `width`: fractional window width in `(0, 1]` (default `0.7`).
    - `height`: fractional window height in `(0, 1]` (default `0.7`).
    - `layout`: `"vertical" | "horizontal"` (default `"vertical"`), using tmux-style split orientation (`"vertical"` splits to the right; `"horizontal"` splits below).
- Support nested config merging across global and trusted-project configs for `councilLayout` and `councilLayout.float`.
- Update Rex pane spawning so that when `councilLayout.layout` is `"float"`:
  - The first spawned member opens in a new Rex floating layer (`session.new_layer`) centered in the caller's window with the configured `width` and `height` and `focus: false`.
  - Subsequent spawned members split inside that same floating layer (`rex split -b <lastLivePane> --split=<right|below> --focus=false`) using the configured `float.layout` direction.
  - Minimizing the floating layer preserves liveness, messaging, kicking, and subsequent splits inside the layer without stealing focus.
  - When all floating members exit or are kicked, the next added member opens a fresh floating layer.
- Preserve existing tiled behavior (`"default"`) whenever `councilLayout.layout` is `"default"` or when running under `tmux` (which does not support floating layers).
- Regenerate `assets/config.schema.json` and update `README.md` and `docs/p2p-council.md` to document `councilLayout`.

## Capabilities

### New Capabilities

### Modified Capabilities
- `p2p-council-config`: Add `councilLayout` (`layout`, `float.width`, `float.height`, `float.layout`) defaults, validation rules, and nested global/project config merging.
- `p2p-council-agent-management`: Extend terminal multiplexer pane layout requirements to support Rex floating-layer spawning for the first member, directional splitting inside the floating layer for subsequent members, caller-window targeting, `focus: false` preservation, and `tmux` fallback to `"default"`.

## Impact

- **Schemas & Config**: `src/schemas/p2p-council.config.schema.ts`, `src/schemas/config.schema.ts`, `src/config/config-loader.ts`, `assets/config.schema.json`.
- **Multiplexer & Spawner**: `src/extensions/p2p-council/terminal-mux.ts`, `src/extensions/p2p-council/state/pi-member-spawner.ts`, `src/extensions/p2p-council/state/external-member-manager.ts`, `src/extensions/p2p-council/p2p-council-state.ts`.
- **Tests & Docs**: Config schema/loader tests, `terminal-mux` and `p2p-council-state` tests, `README.md`, `docs/p2p-council.md`.
