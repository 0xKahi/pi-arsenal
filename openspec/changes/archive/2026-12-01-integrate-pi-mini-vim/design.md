# Design

## Context

See proposal.md for motivation. Current state that shapes the approach:

- `ask_user` has one editor wrapper, `EditorLayer` (`src/extensions/ask-user/ui/editor-layer.ts`), over pi-tui `Editor`. `QuestionTab` pushes it for custom answers, question and option notes, and (as `TextAnswerEditor`) for `text` questions. It works around `Editor` clearing and trimming on submit with a `beforeSubmit` snapshot.
- `/p2p-council` has two single-line layers over pi-tui `Input`: `CreateCouncilLayer` and `MemberNameLayer`. `MemberNameLayer` is pushed from both `CreateCouncilLayer` and `CouncilDetailLayer`, and prefills by feeding the default name through `handleInput` so the caret lands at the end.
- All three layers are `inputPolicy: 'text-focused'`. `ModalDialog` (vendored, `src/libs/modal`) gives such a layer every key, except that Esc first calls the optional `layer.handleEscape(): boolean` and dismisses or pops the layer only when it returns `false`. Tab is not routed to text-focused layers by the shell; `EditorLayer` intercepts Tab itself.
- `ModalDialog` disposes a layer when it is popped, but has no `dispose()` of its own, so layers still on the stack are not disposed when the modal completes. The Pi host calls `dispose()` on the component returned from the `ui.custom` factory when the modal closes.
- `test/libs/modal/dependency-audit.test.ts` forbids `src/libs/modal` from importing anything except Pi host packages.
- `@0xkahi/pi-vim-keys` 1.3.0 is installed in `node_modules` but not declared in `package.json`. Its `./mini` export provides `PiMiniVim.create({ tui, theme, cwd, config? })` returning a factory with `createEditor()` and `createInput()`. Controls expose `handleInput(): boolean`, `handleEscape(): boolean`, `getMode()`, `getValue()`/`getExpandedText()`, `focused`, `render()`, `dispose()`. Defaults: normal mode, no trim, no clear on submit; Enter (`tui.input.submit`) submits in normal and insert mode.

## Goals / Non-Goals

**Goals:**
- One Vim factory per modal open, shared by every control in that modal.
- No control ever leaves the terminal with a stale hardware cursor shape, whether the modal ends by submit, cancel, or abort.
- Keep the vendored modal library unchanged and audit-clean.
- Keep existing business rules (draft retention, trim and empty rules, validation, busy guards) unchanged.

**Non-Goals:**
- No pi-arsenal config for Vim (no `vim` key in config, no schema change). User colors and normal-mode remap come from pi-vim-keys' own config files.
- No Vim in multiverse or in `src/libs/modal` (`SearchablePreview` search, `ModalDialog` filter).
- No change to navigation-view keys in either modal.

## Decisions

### 1. A small tracked factory in `src/libs/mini-vim.ts`

Add `createModalVim({ tui, theme, cwd, onConfigError? })`, which calls `PiMiniVim.create` and returns `{ createEditor, createInput, disposeAll }`. It records every control it creates, and `disposeAll()` disposes each once. It reports `factory.configErrors` through `onConfigError` once per modal open.

- It lives in `src/libs/` (alongside `format/` and `tui-glyphs.ts`), not `src/libs/modal/`, so the modal library stays dependency-free and the audit test is untouched.
- Alternative: call `PiMiniVim.create` in each layer. Rejected: the docs specify one factory per modal open, and per-layer creation re-reads config files on every push.
- Alternative: add a `dispose()` to `ModalDialog` that disposes stacked layers. Rejected for this change: it modifies the vendored library and diverges from upstream pi-qol.

### 2. Each modal owns the factory and disposes it on close

- `ask_user`: `openAskForm` creates the tracked factory inside its `presentModal` callback (with `cwd: ctx.cwd`, config errors to `ctx.ui.notify(..., 'warning')`), passes it to `QuestionTab` through its existing deps object, and returns the dialog with a `dispose()` that calls `vim.disposeAll()`. `finish()` also calls `disposeAll()` so abort and submit paths are covered even if the host disposes late. `disposeAll` is idempotent.
- `/p2p-council`: `buildCouncilModalFactory` takes an options object with `cwd` and optional `onConfigError`, creates the tracked factory inside its dialog factory, and passes it to `CreateCouncilLayer` and `CouncilDetailLayer`, which pass it on to `MemberNameLayer`. The returned component's `dispose()` calls `disposeAll()`. `openP2pCouncilModal` supplies `ctx.cwd` and `ctx.ui.notify`.
- Layers still dispose their own control when popped (`ModalDialog.popLayer` calls `layer.dispose()`), so a popped editor restores the cursor immediately.

### 3. Esc goes through the existing `handleEscape()` hook

Each layer implements `handleEscape(): boolean` by returning `control.handleEscape()`. In insert mode with the default remap, Vim consumes Esc (switches to normal) and the layer stays. In normal mode with nothing pending, Vim returns `false` and `ModalDialog` pops the layer as before. No change to `ModalDialog` routing.

- Alternative: force Esc to always pop. Rejected: with the default `escape` remap, normal mode would be unreachable.
- With a user remap such as `kj`, Esc in insert mode returns `false` and pops the layer directly. This follows the user's own config and is accepted.

### 4. All controls start in insert mode with caret at end

`createEditor({ initialMode: 'insert', initialText, cursor: 'end', onSubmit })` and `createInput({ initialMode: 'insert', modePrefix: true, initialText, cursor: 'end', onSubmit, onChange })`. This replaces the `MemberNameLayer` key-feeding prefill workaround.

### 5. Submit through `onSubmit`, drop the `beforeSubmit` workaround

Mini defaults (`submit.trim: false`, `submit.clear: false`) give `onSubmit` the full expanded text without clearing the buffer, which is what `EditorLayer` emulates today. `EditorLayer` drops `beforeSubmit` and its Enter pre-check, and lets the editor handle Enter. The p2p layers stop intercepting `Key.enter` and call their existing `submit()` from `onSubmit`; the `busy` guard stays at the top of `handleInput`. Trim and empty rules stay in `form-state.ts` and the p2p validators.

### 6. Keep Tab interception and treat unused keys as no-ops

`EditorLayer` still intercepts Tab and Shift+Tab before the editor in every mode (save draft, move tab). Keys the control does not use (`handleInput` returns `false`, e.g. `q` in normal mode, or ↑/↓ in a single-row input) are ignored by the layer; they never reach the navigation scheme because the layer is text-focused.

### 7. Mode visibility and mode-aware hints

The editor keeps the default border with the mode label (`modeLabel: 'border'`). Inputs use `modePrefix: true` (`N`/`I`/`V`/`L`/`R`). `EditorLayer.hints()` and the p2p layers' hints show `Esc Normal` in insert mode and `Esc Back` otherwise. The layers call `tui.requestRender()` from `onModeChange` so hints update with the mode.

### 8. `EditorLayer` keeps its viewport slicing

`MiniVimEditor` renders the full buffer with `CURSOR_MARKER` on the caret row like pi-tui `Editor`, so the existing bounded-height window logic in `EditorLayer.render` stays. The hand-built `EditorTheme` is removed because the factory takes the Pi `Theme` directly.

### 9. Tests isolate pi-vim-keys config and extend fake TUIs

A shared test helper provides a fake TUI with `requestRender()`, `getShowHardwareCursor()`, `terminal.rows`, and `terminal.write()`. Suites that create controls set `PI_CODING_AGENT_DIR` to an empty temp directory and pass an empty temp `cwd`, so the developer's real pi-vim-keys config never affects results. Use duck typing (`getMode` in control), never `instanceof`, for mini controls.

## Risks / Trade-offs

- [Two-step Esc surprises users who do not use Vim] → Insert-mode start keeps typing unchanged; the mode label and `Esc Normal` hint show what Esc will do. Accepted as an intentional interaction change (marked BREAKING in the proposal).
- [Hardware cursor shape left changed after the modal closes] → Tracked factory with idempotent `disposeAll()` called from both the component `dispose()` and the completion path; tests assert dispose on submit, cancel, and abort.
- [User's real pi-vim-keys config leaks into tests] → `PI_CODING_AGENT_DIR` and `cwd` point at empty temp dirs in every suite that creates controls.
- [Invalid user pi-vim-keys config] → Mini skips invalid files and reports them; we surface each as a warning notification and continue with defaults.
- [pi-tui version skew between pi-vim-keys and the host] → pi-vim-keys declares pi-tui and pi-coding-agent as `*` peers and resolves the host copies; the repo's dev copy is pi-tui 1.7.0.
- [Mode label border changes editor height or look] → Same border rows as the pi-tui editor; verify bounded-height rendering in `editor-layer.test.ts`.

## Migration Plan

Ship as a minor release with a changeset describing the Vim editors and two-step Esc. Rollback is a revert of the change; there is no persisted state or config to migrate.
