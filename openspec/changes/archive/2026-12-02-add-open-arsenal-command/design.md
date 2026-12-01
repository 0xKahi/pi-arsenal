# Design

## Context

See proposal.md for motivation and specs/ for required behavior.

Current state that shapes the approach:

- `ConfigLoader` (src/config/config-loader.ts) resolves config once per `session_start`: defaults, then global `<agentDir>/extensions/pi-arsenal/config.json`, then trusted project `<cwd>/.pi/extensions/pi-arsenal/config.json`. Nothing in pi-arsenal writes config today.
- Multiverse and p2p council register their command and Pi Vim key listener only during one-time activation, which runs only when the feature is enabled at session start (multiverse.extension.ts:103-112, 303-321; p2p-council.extension.ts:218-236, 265-281). Pi creates a new extension runtime on reload, new, resume, and fork, so for a given runtime "listener exists" equals "enabled at this runtime's session start".
- `src/libs/modal` provides `ModalDialog` (tabs, per-tab layer stacks, Vim scheme, inline/overlay presenter) and `ListTab` (rows, `onConfirm`, `footer` hook). A dependency audit test forbids `src/libs/modal` from importing pi-arsenal config code.
- Text-focused layers receive Tab as input before tab switching (modal-dialog.ts:149-156), so adding a second tab to the p2p modal does not affect its name inputs.
- Pi's own `/mcp` manager is the UX reference: inline list, then a per-item action menu with global/project enable and disable.

## Goals / Non-Goals

**Goals:**
- One shared settings component used by the Arsenal sub-modal and by the Multiverse and p2p Settings tabs.
- The Arsenal module does not import Multiverse or p2p modal code.
- Config writes never damage a user's file.

**Non-Goals:**
- Applying changes in the current session (no live activation or deactivation, no automatic reload).
- Editing any setting other than `enabled` (layouts, subagents, presets stay hand-edited).
- Changing when or how `ConfigLoader` resolves config for the running session.

## Decisions

### 1. New module `src/extensions/arsenal/`
`registerArsenal(pi, { config })` is called from `index.ts` after the config `session_start` handler. It always registers `/open-arsenal` and `pi.events.on(piVimKeyEventId('open_arsenal'))`, keeping a `latestCtx` the same way the other features do. `open_arsenal` is added to `SUB_EXTENSION_IDS` in `src/constants.ts`.

Layout:
- `arsenal.extension.ts`: registration, `openArsenal(ctx)`, routing after the modal resolves
- `features.ts`: static feature descriptors `{ id, label, hasOwnModal }` in display order
- `config-store.ts`: reads layer values and writes `enabled` (decisions 4 and 5)
- `settings/feature-settings-view.ts`: the shared settings list, plus the reload-notice state
- `modal/open-arsenal-modal.ts`: the Arsenal `ModalDialog` (single `ListTab`; the settings view is pushed as a layer)

It lives outside `src/libs/modal` because it touches config.

### 2. Open feature modals by emitting their existing Pi Vim key event
The Arsenal modal resolves `{ action: 'open-feature', id }`. After `await` returns, which means the inline modal has closed, the handler calls `pi.events.emit(piVimKeyEventId(id), undefined)`. The feature's own listener then opens its modal on its default tab.

- Why: no import from arsenal into feature modal code, and nothing new to register on the feature side. The listener already performs the TUI guard and error notification.
- Emitting only after the modal closes avoids two inline `ctx.ui.custom` screens at once.
- Alternatives considered:
  - Importing each feature's `openModal`: rejected because it couples arsenal to feature internals and their activation state.
  - An opener registry that features fill in on activation: workable, but it adds a new API for the same result the event bus already gives.
  - A new, non-vim channel name: rejected because it duplicates listeners. The existing string is the stable public contract, and `piVimKeyEventId` keeps one source for it.

### 3. Route by "active in this session", read from the running config
`emit` returns nothing, so arsenal cannot ask whether a listener exists. It decides from `config.getMultiverse().enabled` / `config.getP2pCouncil().enabled` of the running `ConfigLoader`, which is the exact value that gated activation (decision context above). Rows display the on-disk state (decision 4), but Enter routes by the running state. These can differ until reload, and the spec scenarios cover both directions.

### 4. Reading on-disk state without touching the running config
`config-store.ts` reads both files' raw JSON each time the Arsenal list or a settings view (re)renders its state. It reports per feature the global value, the project value (only when `ctx.isProjectTrusted()`), and the effective value and source (`project` > `global` > `default`). It uses existing path helpers from `src/utils/path.util.ts`.

- It does not call `ConfigLoader.initializeConfig`, so the running session's config is never replaced.
- If a file cannot be parsed, that layer is treated as unset for display, and the view shows an error notice naming the file. Writes to that file are refused (spec: unreadable configuration is not overwritten).
- Only `enabled` is read. Full schema validation stays in `ConfigLoader`.

### 5. Writing: raw JSON read-modify-write
Steps:
1. Read the target file. A missing file means `{}`. Invalid JSON or a non-object top level aborts with an error.
2. Set `obj[featureId].enabled`, creating the feature object if needed. Reset deletes only `obj[featureId].enabled` and leaves any (possibly empty) feature object in place.
3. Create the directory with `mkdir -p` and mode `0o700`.
4. Write with `Atomic.write` (temp file plus rename, mode `0o600`), using `JSON.stringify(obj, null, 2) + '\n'`.

- Why raw: parsing through the zod partial schema strips unknown keys and `$schema`, and would also materialize defaults.
- Key order is preserved by JS insertion order. Original whitespace is not preserved, which is acceptable for these files.
- Project actions are refused unless `ctx.isProjectTrusted()`. The view hides them in that case, and the store checks again.

### 6. Shared settings view and reload notice
`FeatureSettingsView` is built on `ListTab`:
- Detail lines, like `/mcp`'s server menu: `global: <path>`, `project override: <path>` when one exists, and `State: enabled|disabled`.
- The rows follow `/mcp`'s action rule. Only the opposite of the effective state is offered. Without a project override: `Enable`/`Disable` (description `saved to the global config.json`), plus `Enable/Disable in this project` (`saved to the project config.json`) when trusted. With a trusted project override: `Enable`/`Disable` writing the project file, plus `Reset project override`. Untrusted: only the global toggle.
- `onConfirm` performs the write, then re-reads state and rebuilds its rows, so Reset appears or disappears and the header updates.

The reload notice is a `ReloadNotice` object (`{ changed: boolean }`) created once per modal open and passed to every settings view in that modal. A successful write sets `changed`. The `ListTab` footer hook, and the Arsenal list's footer, render `reload for changes to take effect` with `theme.fg('warning', …)` while `changed` is true. A new modal gets a new object, so the notice does not carry over (spec: option a).

Uses:
- Arsenal modal: the view is pushed as a layer on the feature list. Popping it re-reads the list state.
- Multiverse modal: appended as the last tab, `[Settings]`. The default tab stays `[Switch Agents]`.
- p2p modal: appended as the second tab, `Settings`. It inherits the configured layout because it lives in the same `ModalDialog`.

### 7. Arsenal modal presentation (mirrors `/mcp`)
Always inline, matching `/mcp`. Reference: `pi-coding-agent/dist/extensions/mcp/index.js` (`serversMenu`, `serverMenu`) and `ui.js` (`frame`, `menu`).
- Frame: accent top and bottom border, title `theme.fg('accent', theme.bold('Arsenal'))`, blank line, body, blank line, dim footer of key hints (`enter manage • esc close` on the list, `enter select • esc back` in settings). Key hints are `dim` key + `muted` label.
- List rows: `→ ` cursor on the selected row (two spaces otherwise), a fixed-width name column, then `<enabled|disabled> · <scope>`. Scope is `global` or `default`, with `, project override` appended when the trusted project sets `enabled`. The selected row's name and status are `accent`. Other names use normal text and statuses use `muted`. No status glyphs.
- The settings view uses the same row style inside the Multiverse and p2p tabs.
- The reload notice stays (`/mcp` applies changes live, we do not). It is shown in `warning` above the footer.

## Risks / Trade-offs

- [Running state and listeners drift apart, for example if activation fails after config said enabled, so Enter emits into nothing] → Routing reads the same values that gate activation. A unit test asserts the emitted channel equals each feature's `PI_VIM_KEY_EVENT_ID`. If drift is ever observed, switch to decision 2's registry alternative.
- [A project override hides the global value] → As in `/mcp`, the override is shown in the row (`, project override`), toggles write to the project file, and Reset project override returns to the global value.
- [Two Pi processes writing the same file at once: last writer wins] → Atomic rename prevents torn files. Lost updates on a rare race are acceptable for a manual toggle.
- [Rewriting a file normalizes its indentation] → Documented. Content and key order are kept.
- [Disabling p2p council or Multiverse leaves it running until reload, which may surprise users] → The reload notice is shown immediately in warning color.

## Migration Plan

Additive only: no schema or config format changes. Existing config files are read and written in place. Rollback is removing the `registerArsenal` call and the two extra tabs.
