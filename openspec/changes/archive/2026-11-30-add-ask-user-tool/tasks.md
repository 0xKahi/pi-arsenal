# Tasks

## 1. Configuration and gating

- [x] 1.1 Add `src/schemas/ask-user.config.schema.ts` (`enabled` default `false`, partial schema) and wire `ask_user` into `ConfigSchema` / `ConfigPartialSchema`; verify with tests in `test/config/config-loader.test.ts` for the disabled default and invalid `enabled` value
- [x] 1.2 Add `ConfigLoader.getAskUser()` and the `ask_user` shallow merge; verify trusted-project override and untrusted-project-ignored scenarios in `test/config/config-loader.test.ts`
- [x] 1.3 Regenerate `assets/config.schema.json` with `bun run buildSchema`; verify it defines `ask_user.enabled` as a boolean
- [x] 1.4 Create `src/extensions/ask-user/ask-user.extension.ts` that registers a stub `ask_user` tool at load and toggles it with `PiToolManager` on every `session_start`, and register it in `index.ts` after the config handler; verify in `test/extensions/ask-user/ask-user.extension.test.ts` (disabled default, enabled, config change between sessions, renderers registered while disabled)
- [x] 1.5 Document the `ask_user` config section in `README.md`; verify the documented JSON parses against the schema

## 2. Modal library extensions

- [x] 2.1 Add optional `options.blocked` to `presentModal` and pass it to `ctx.ui.custom` for both layouts; verify in a new `test/libs/modal/presenter.test.ts` that it is forwarded when given and absent otherwise
- [x] 2.2 Add `ModalDialogOptions.onDismissRequest` (veto on `false`) to `ModalDialog.dismiss`; verify in `test/libs/modal/modal-dialog.test.ts` that veto keeps the dialog open, allow completes with `cancelValue`, and layer pop still precedes it
- [x] 2.3 Add public `ModalDialog.moveTab(delta)` / `selectTab(index)` and optional `ModalTab.onActivate()` invoked on every activation; verify wrap-around, layer focus sync, and activation calls in `test/libs/modal/modal-dialog.test.ts`
- [x] 2.4 Record the three additions as local adaptations in `src/libs/modal/UPSTREAM.md`; verify `bun test test/libs/modal` and existing p2p-council / multiverse modal tests still pass

## 3. Input schema and validation

- [x] 3.1 Implement `src/extensions/ask-user/schema.ts` (TypeBox: title, questions, type `single|multi|preview|text`, options with value/label/description/preview/recommended) with field descriptions for the model; verify the schema compiles and is exported for the tool
- [x] 3.2 Implement `normalize.ts` returning normalized questions (default type `single`, `Q<n>` labels) or a full issues list with field paths; verify every "Input validation" and "Tool input contract" scenario in `test/extensions/ask-user/normalize.test.ts`

## 4. Form state and result serialization

- [x] 4.1 Implement pure transitions in `state/form-state.ts` (single select/clear, multi toggle, custom save/select/remove, text save, notes, defer toggle clearing answers and keeping notes, answer clearing defer, dirty detection); verify the Single-choice, Multi-choice, Custom answer row, Notes, and Defer scenarios in `test/extensions/ask-user/form-state.test.ts`
- [x] 4.2 Implement `state/result.ts` deriving statuses (`answered`/`skipped`/`deferred`/`needs_clarification`) and the structured `details` (option notes filtered on submit, kept on elaborate; cancel → no answers); verify Question outcome statuses and Structured result scenarios in `test/extensions/ask-user/result.test.ts`
- [x] 4.3 Implement `state/format.ts` model-facing text for answered, skipped, deferred (shared question formatter), elaborate, cancelled, and non-TUI fallback; verify the Skipped, Deferred, Elaborate, Cancelled, and Non-interactive fallback scenarios with snapshot-style assertions in `test/extensions/ask-user/format.test.ts`

## 5. Form UI

- [x] 5.1 Implement `ui/ask-navigation.ts` wrapping the shared `VimNavigationScheme` (j/k) with Ctrl+C dismiss; verify key → action mapping in `test/extensions/ask-user/ask-navigation.test.ts`
- [x] 5.2 Implement `ui/editor-layer.ts` (text-focused layer over pi-tui `Editor`: Enter submit, newline keys passed through, Tab/Shift+Tab save draft and move tab, Esc via shell keeps draft); verify Editor key precedence and Esc-keeps-draft scenarios in `test/extensions/ask-user/editor-layer.test.ts`
- [x] 5.3 Implement `ui/question-tab.ts` for single/multi/preview/text (option rows with number, description, recommended marker, scrolling viewport, custom row, preview split pane ≥ 90 cols, text tab auto-editor via `onActivate`, tab label markers, context hints); verify layout and key scenarios by driving the tab in `test/extensions/ask-user/question-tab.test.ts`
- [x] 5.4 Implement `ui/review-tab.ts` (per-question summary with statuses and notes; Submit/Elaborate/Cancel via Up/Down/j/k + Enter; digits only highlight); verify Review tab and partial-submit scenarios in `test/extensions/ask-user/review-tab.test.ts`
- [x] 5.5 Implement `ui/open-ask-form.ts` (inline `presentModal` with `blocked`, single idempotent `finish`, dirty-cancel double press via `onDismissRequest`, abort-signal listener, working indicator hidden/restored); verify Cancellation and External abort scenarios with a fake UI in `test/extensions/ask-user/open-ask-form.test.ts`

## 6. Tool wiring and rendering

- [x] 6.1 Implement `ask-user.tool.ts` `execute`: disabled guard, normalize → invalid result, `ctx.mode !== 'tui'` → fallback result, else open form; on user cancel call `ctx.abort()`; return `{ content, details }`; verify end-to-end paths with a fake context in `test/extensions/ask-user/ask-user.tool.test.ts`
- [x] 6.2 Add description, `promptSnippet`, and concise `promptGuidelines` covering when and how to ask (outcome handling stays in the result text); verify the Model guidance scenario by asserting guideline content in `ask-user.tool.test.ts`
- [x] 6.3 Implement `ui/render-transcript.ts` `renderCall` / `renderResult` (count + labels; per-question ✓ / skipped / ⏸ deferred; `Cancelled` / `Invalid input`); verify the Transcript rendering scenario in `test/extensions/ask-user/render-transcript.test.ts`
- [x] 6.4 Document the `ask_user` tool (question types, keys, outcomes) in `README.md`; verify the documented keymap matches `ask-navigation.ts` hints

## 7. Integration checks

- [x] 7.1 Run `bun run check` and `bun test`; verify lint, type-check, and the full suite pass
- [x] 7.2 Manually exercise the tool in pi TUI with `ask_user.enabled: true` (single, multi, preview, text, notes, defer, elaborate, dirty cancel) and in print mode; verify behavior matches the spec scenarios
- [x] 7.3 Run `openspec validate add-ask-user-tool --strict`; verify it passes

## Workflow follow-up

- Archive the change after review and manual verification.
