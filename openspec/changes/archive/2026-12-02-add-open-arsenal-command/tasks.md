# Tasks

## 1. Config store (read layers, write `enabled`)

- [x] 1.1 Create `src/extensions/arsenal/features.ts` with the ordered feature descriptors (`multiverse`, `p2p_council`, `ask_user`, `tmux_popup`; `hasOwnModal` for the first two) and add `open_arsenal` to `SUB_EXTENSION_IDS` in `src/constants.ts`; verify with `bun run type-check`
- [x] 1.2 Implement the read side of `src/extensions/arsenal/config-store.ts`: raw global/project `enabled` per feature, project ignored when untrusted, effective value and source (`project` > `global` > `default`), unreadable file reported as an error and treated as unset; verify with `test/extensions/arsenal/config-store.test.ts` covering every spec "Feature list" scenario
- [x] 1.3 Implement the write side: set or reset `enabled` by raw JSON read-modify-write, `mkdir -p` (0o700), `Atomic.write`, refuse invalid JSON / non-object files and untrusted project writes; verify with tests for new-file creation, preservation of `$schema` and unrelated keys, reset removing only `enabled`, and malformed-file refusal leaving the file byte-identical

## 2. Shared settings view and reload notice

- [x] 2.1 Implement `ReloadNotice` and `FeatureSettingsView` in `src/extensions/arsenal/settings/` on top of `ListTab`: state header, action rows filtered by trust and project value, write on confirm, rebuild rows after a write, warning-colored `reload for changes to take effect` footer while the notice is set; verify with `test/extensions/arsenal/settings/feature-settings-view.test.ts` covering the "Feature settings actions" and "Changes apply after reload" scenarios
- [x] 2.2 Confirm `src/libs/modal` still does not import arsenal or config code; verify `test/libs/modal/dependency-audit.test.ts` passes

## 3. Arsenal modal, command, and key event

- [x] 3.1 Build `src/extensions/arsenal/modal/open-arsenal-modal.ts`: inline `ModalDialog` with one `ListTab` of the four feature rows (`<feature> • enabled|disabled (<source>)`), pushing `FeatureSettingsView` as a layer, re-reading state when the layer pops, resolving `close` or `open-feature`; verify with modal tests for row rendering, j/k/Enter/Esc navigation, sub-modal back-out, and the footer notice
- [x] 3.2 Implement `registerArsenal` in `src/extensions/arsenal/arsenal.extension.ts`: always register `/open-arsenal` and the `open_arsenal` Pi Vim key listener (with `latestCtx`), refuse non-TUI mode with a notification, route by the running config (active `multiverse`/`p2p_council` gives `open-feature`, otherwise the settings sub-modal), and emit `piVimKeyEventId(id)` only after the modal resolves; verify with `test/extensions/arsenal/arsenal.extension.test.ts` asserting the emitted channel equals each feature's `PI_VIM_KEY_EVENT_ID` and covering the active, inactive, and drift scenarios
- [x] 3.3 Call `registerArsenal(pi, { config })` from `index.ts` after the config `session_start` handler; verify `/open-arsenal` is registered with every feature disabled in an extension wiring test
- [x] 3.4 Document `/open-arsenal`, its key event (`pi.vimKeys.event:pi-arsenal.open_arsenal`), the settings actions, and the reload requirement in `README.md`; verify the documented event string matches `piVimKeyEventId('open_arsenal')`

## 4. Settings tab in the Multiverse modal

- [x] 4.1 Append a `[Settings]` tab (a `FeatureSettingsView` for `multiverse`, with a per-open `ReloadNotice`) to `buildMultiverseModalFactory` in `src/extensions/multiverse/modal/open-multiverse-modal.ts`, keeping `[Switch Agents]` as the initial tab; verify with tests in `test/extensions/multiverse/modal/` for tab order and default tab, disabling from Settings (config written, feature still active, notice shown), and Settings showing only `multiverse`
- [x] 4.2 Update `docs/multiverse.md` (modal tab list and Settings tab behavior); verify the text matches the modified "Multiverse persona-switching modal" requirement

## 5. Settings tab in the p2p council modal

- [x] 5.1 Add a `Settings` tab (a `FeatureSettingsView` for `p2p_council`, with a per-open `ReloadNotice`) after the council list in `src/extensions/p2p-council/modal/open-p2p-council-modal.ts`; verify with tests in `test/extensions/p2p-council/modal/` that the modal opens on the council list, Tab in the insert-mode create-name view stays text input, the overlay layout is kept on the Settings tab, and disabling writes config without disconnecting
- [x] 5.2 Update `docs/p2p-council.md` and the p2p section of `README.md` with the Settings tab; verify the docs match the "Council modal Settings tab" requirement

## 6. Integration checks

- [x] 6.1 Run `bun run check` and `bun test` and verify both pass with no new warnings
- [x] 6.2 Manual TUI check: with all features disabled, run `/open-arsenal`, choose `Enable` for `multiverse` (saved to the global config), confirm the notice, `/reload`, confirm the `multiverse` row now opens the Multiverse modal on `[Switch Agents]`, then disable it from its `[Settings]` tab and confirm it stays active until reload
- [x] 6.3 Run `openspec validate add-open-arsenal-command` and verify it passes (`--strict` reports only the length warning on the existing "Multiverse persona-switching modal" requirement, which was already over 500 characters)
- [x] 6.4 Add a changeset (`bun run changeset`, minor) describing `/open-arsenal` and the new Settings tabs; verify the file exists under `.changeset/`

## 7. Match Pi's `/mcp` manager

- [x] 7.1 Change the settings action rule in `src/extensions/arsenal/settings/feature-settings-view.ts` to `/mcp`'s: only the opposite of the effective state, each with a `saved to the global|project config.json` description; `in this project` toggles only when trusted and no project override; with an override, `Enable`/`Disable` write the project file and `Reset project override` is offered; verify with updated `test/extensions/arsenal/**` covering the "Feature settings actions" and "Toggling with a project override writes the project file" scenarios
- [x] 7.2 Restyle the Arsenal list and settings view like `/mcp` (design decision 7): accent borders and bold title, `→ ` cursor, fixed-width name column, `<enabled|disabled> · <scope>[, project override]` status in `muted` (whole row `accent` when selected), `/mcp`-style detail lines, dim key-hint footer, warning reload notice; verify with updated modal and settings view render tests
- [x] 7.3 Update the Multiverse and p2p Settings tab tests, `README.md`, `docs/multiverse.md`, and `docs/p2p-council.md` for the new action labels and row style; verify `bun run check` and `bun test` pass
