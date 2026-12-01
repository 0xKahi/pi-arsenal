# Proposal

## Why

pi-arsenal ships four opt-in features (`multiverse`, `p2p_council`, `ask_user`, `tmux_popup`), but the only way to see or change which are enabled is to hand-edit the global or project `config.json`. Users need one place, similar to Pi's `/mcp` manager, to see each feature's state and enable or disable it globally or per project without editing JSON.

## What Changes

- Add an always-registered `/open-arsenal` command and a matching Pi Vim key event (`pi.vimKeys.event:pi-arsenal.open_arsenal`) that open an inline "Arsenal" modal listing all four features with their enabled/disabled state and the config layer it comes from (`global` or `project`).
- Selecting a feature:
  - `multiverse` or `p2p_council` that is active in the current session: closes the Arsenal modal and opens that feature's existing modal on its default tab, by emitting the feature's existing Pi Vim key event.
  - Any other feature, or `multiverse`/`p2p_council` while inactive in the current session: opens a settings sub-modal.
- The list and the settings sub-modal look and behave like Pi's `/mcp` manager. Rows read `<feature>   <enabled|disabled> · <scope>`. Settings offer only the opposite of the current state: `Enable` or `Disable` saved to the global config, plus `Enable/Disable in this project` for trusted projects. When the project already overrides the feature, only `Enable` or `Disable` (saved to the project config) and `Reset project override` are offered.
- Settings actions write `enabled` to the global or project pi-arsenal `config.json` and keep all other content of the file. Nothing is reloaded automatically. After a change, the modal shows a warning-colored footer `reload for changes to take effect`.
- Add a `Settings` tab to the `/multiverse` and `/p2p-council` modals. It offers the same settings actions for that feature only.

## Capabilities

### New Capabilities
- `open-arsenal`: the `/open-arsenal` command and key event, the feature list, routing into existing feature modals, the per-feature settings actions, config persistence for those actions, and the reload notice.

### Modified Capabilities
- `multiverse-orchestrator`: the Multiverse modal gains a `[Settings]` tab next to its existing tabs.
- `p2p-council-command`: the council modal gains a `Settings` tab next to its council list.

## Impact

- **Code:** new `src/extensions/arsenal/` (command, modal, settings view, config writer); `index.ts` registration; `src/constants.ts` (new `open_arsenal` key event id); `src/config/config-loader.ts` (reading per-layer values without changing the running config); multiverse and p2p-council modal factories (extra tab).
- **Config files:** pi-arsenal can now write `<agentDir>/extensions/pi-arsenal/config.json` and `<cwd>/.pi/extensions/pi-arsenal/config.json`. The config schema and when config is read (session start) are unchanged.
- **Docs:** README and `docs/multiverse.md` / `docs/p2p-council.md` describe the new command, key event, and Settings tab.
- **Dependencies:** none new.
