# Tasks

## 1. Config Schema, Loader, and Documentation

- [x] 1.1 Add `P2pCouncilFloatLayoutSchema`, `P2pCouncilLayoutSchema`, and their partial schemas (`councilLayout` defaulting to `{ layout: 'default', float: { width: 0.7, height: 0.7, layout: 'vertical' } }`, `width`/`height` in `(0, 1]`) to `src/schemas/p2p-council.config.schema.ts` and update the default literal in `src/schemas/config.schema.ts`; verify with `bun test test/config/p2p-council.config.schema.test.ts` after adding schema validation cases (defaults, partial float, invalid mode/orientation/bounds).
- [x] 1.2 Update `ConfigLoader.mergeConfig` in `src/config/config-loader.ts` to nested-merge `p2p_council.councilLayout` and `p2p_council.councilLayout.float` across global and trusted-project configs; add loader merge and invalid-override tests in `test/config/config-loader.test.ts` and verify with `bun test test/config/config-loader.test.ts`.
- [x] 1.3 Regenerate `assets/config.schema.json` via `bun run buildSchema` and document `p2p_council.councilLayout` in `README.md` and `docs/p2p-council.md`; verify `assets/config.schema.json` contains `councilLayout` and doc example parses in `bun test test/config/p2p-council.config.schema.test.ts`.

## 2. Rex Floating Layer in TerminalMux

- [x] 2.1 Extend `TerminalMux.computeSplitTarget` in `src/extensions/p2p-council/terminal-mux.ts` to accept optional `mux` and `councilLayout`, returning a centered float target (`mode: 'float'`, `bounds: [x, y, width, height]`) for the first Rex member when `councilLayout.layout === 'float'`, directional splits (`right` for `'vertical'`, `below` for `'horizontal'`) for subsequent Rex floating members, and default tiled splits (`right` then `below`) for `'default'` or `tmux`; verify with unit tests in `test/extensions/p2p-council/terminal-mux.test.ts`.
- [x] 2.2 Extend `TerminalMux.splitPane` in `src/extensions/p2p-council/terminal-mux.ts` to handle `mode: 'float'` on `rex` by looking up the caller block's `window_id` via `rex block inspect <callerPaneId> --json` (best-effort fallback when omitted/failing), calling `rex api call -s <callerPaneId> session.new_layer <payload>` with `com.superlogical.terminal.shell`, `command`, optional `cwd`/`env`, centered `bounds`, and `focus: false`, and returning `block_ids[0]`; add unit tests in `test/extensions/p2p-council/terminal-mux.test.ts` covering `window_id` resolution, fallback without `window_id`, env/cwd/command forwarding, and malformed/empty responses, and verify with `bun test test/extensions/p2p-council/terminal-mux.test.ts`.

## 3. Spawner and Council State Wiring

- [x] 3.1 Pass `() => deps.getConfig?.().councilLayout` from `P2pCouncilState` (`src/extensions/p2p-council/p2p-council-state.ts`) into `PiMemberSpawner` (`src/extensions/p2p-council/state/pi-member-spawner.ts`) and forward `mux` and `councilLayout` from `PiMemberSpawner.computeSpawnTarget` to `terminalMux.computeSplitTarget` (covering both Pi and external Claude/Gemini spawns); add integration tests in `test/extensions/p2p-council/p2p-council-state.test.ts` verifying first-member float creation, subsequent vertical/horizontal splits inside the float, recreation after all floating panes close, and `tmux` fallback, and verify with `bun test test/extensions/p2p-council/p2p-council-state.test.ts`.

## 4. Verification

- [x] 4.1 Run `bun run check` and `bun test` across the repository and confirm linting, type-checking, and all tests pass with zero errors.
