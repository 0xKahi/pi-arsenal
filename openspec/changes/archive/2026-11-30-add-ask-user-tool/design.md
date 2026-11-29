# Design

## Context

See proposal.md for motivation and scope; behavior is specified in `specs/ask-user/spec.md` and `specs/ask-user-config/spec.md`.

Relevant current state:

- **Modal library** (`src/libs/modal/`, vendored from pi-qol, see `UPSTREAM.md`). `ModalDialog` owns framing, the tab strip (labels re-read every render), Tab/Shift+Tab cycling, per-tab layer stacks, notices, and the hint footer. Text-focused layers receive every raw key except Esc; Esc pops the top layer, else completes the dialog with `cancelValue`. `presentModal(ui, 'inline' | 'overlay', factory)` mounts via `ctx.ui.custom`; `inline` passes no options, so the component replaces the editor slot.
- **Navigation schemes**: `PiKeybindingsScheme` maps `tui.select.*` (Up/Down, PageUp/PageDown, Enter → `confirm`, Esc/Ctrl+C → `dismiss`). Unhandled keys fall through to the active layer/tab.
- **Feature gating**: config is only known at `session_start` (project trust). `p2p_council` and `multiverse` register tools at load so restored history keeps its renderers, then toggle activity per session (`PiToolManager.addActive/removeActive`). `tmux_popup` registers lazily on first enabled session.
- **Pi APIs** (pi-coding-agent 1.7.0): `ctx.ui.custom(factory, { overlay, blocked })`, `ctx.mode`, `ctx.abort()`, tool `promptSnippet`/`promptGuidelines`/`renderCall`/`renderResult`; pi-tui `Editor`.
- Reference implementation studied: `@saifymatteo/pi-agent-ask` 2.0.1 (separate repo). We copy its separation of state / serialization / rendering and its result vocabulary, not its controller.

## Goals / Non-Goals

**Goals:**
- Pure, terminal-free form state and result serialization so every spec scenario is unit-testable.
- Reuse `ModalDialog` for framing, tabs, layers, and hints; extend the library only with small, additive, optional hooks.
- One central completion path for submit / elaborate / cancel / abort.

**Non-Goals:**
- Changing existing modal consumers (p2p-council, multiverse) — all library additions are opt-in.
- Mouse support, long-preview file loading, configurable keymaps.

## Decisions

### 1. Module layout

```
src/extensions/ask-user/
  ask-user.extension.ts     register tool at load; session_start activation gate
  ask-user.tool.ts          definition: schema, guidelines, execute, renderers
  schema.ts                 TypeBox input schema
  normalize.ts              validation -> issues[] | normalized form
  state/
    form-state.ts           immutable state + pure transitions
    result.ts               state -> details (statuses, answers, notes)
    format.ts               details -> model-facing text (skip/defer/elaborate/cancel/fallback)
  ui/
    open-ask-form.ts        presentModal wiring, abort handling, finish()
    question-tab.ts         ModalTab for single/multi/preview/text questions
    review-tab.ts           ModalTab for Review
    editor-layer.ts         text-focused ModalLayer wrapping pi-tui Editor
    ask-navigation.ts       NavigationScheme: VimNavigationScheme + Ctrl+C dismiss
    render-transcript.ts    renderCall / renderResult
src/schemas/ask-user.config.schema.ts
test/extensions/ask-user/   mirrors the above
```

Rationale: mirrors pi-ask's proven split (transitions vs. serialization vs. rendering) at a fraction of the size; tabs/layers are thin views over `form-state`.

### 2. Form state model

```
FormState {
  questions: NormalizedQuestion[]          // id, label, prompt, type, options
  answers: Record<id, {
    selected: string[]                     // option values, in option order
    custom?: { text: string; selected: boolean }   // "Type your own"
    text?: string                          // text questions
    note?: string
    optionNotes: Record<value, string>
    deferred: boolean
  }>
  dismissArmed: boolean                    // dirty-cancel double press
}
```

All key handling maps to pure transitions (`select`, `toggle`, `saveCustom`, `saveText`, `saveNote`, `toggleDefer`, ...) that return a new state plus an optional "advance" intent; tabs translate the intent into a dialog tab move. Status (`answered` / `skipped` / `deferred` / `needs_clarification`) is derived at serialization time, never stored. Deferring clears `selected`, `custom`, and `text` but keeps notes; any answer transition clears `deferred`.

Alternative considered: mutable per-tab state. Rejected — cross-tab Review summary and statuses need one source of truth, and pure transitions are trivially testable.

### 3. Modal library extensions (additive, optional)

| Addition | Why | Default behavior |
|---|---|---|
| `presentModal(ui, layout, factory, options?: { blocked? })` passes `blocked` to `ctx.ui.custom` | OSC 7501 "waiting for input" status | unchanged when omitted |
| `ModalDialogOptions.onDismissRequest?: () => boolean` consulted before completing with `cancelValue`; `false` vetoes | dirty-cancel double press | unchanged when omitted |
| `ModalDialog.moveTab(delta)` / `selectTab(index)` public | Enter / digit / `d` / editor Tab advance | n/a (new methods) |
| `ModalTab.onActivate?()` called when a tab becomes active | text questions auto-push their editor layer | unchanged when omitted |

Each is recorded in `UPSTREAM.md` as a local adaptation so pi-qol syncs don't silently drop them. Alternative considered: a bespoke component outside the library (as pi-ask does). Rejected — duplicates framing, tab strip, and hint footer already maintained here.

### 4. Input routing

```
key --> ModalDialog
         |-- top layer text-focused (editor)?
         |     Esc -> pop layer (draft kept)          [shell]
         |     Tab / Shift+Tab -> save draft, moveTab  [editor-layer]
         |     else -> pi-tui Editor (Enter submit, Shift+Enter newline; j/k/q/digits typed)
         |-- Tab / Shift+Tab -> switch tab             [shell]
         |-- AskNavigation scheme
         |     Up/k -> step-back, Down/j -> step-forward, gg/G -> first/last, C-u/C-d -> page
         |     Enter -> confirm, Esc/q/C-c -> dismiss (-> onDismissRequest)
         '-- unhandled -> active tab: Space, 1-9, n, N (shift+n), d
```

`AskNavigationScheme` wraps the shared `VimNavigationScheme` (as p2p-council and multiverse use) and adds Ctrl+C as a dismiss key; hints are the shared `↑↓/jk` hints. Printable keys never reach the scheme while an editor is focused, so `j`/`k` are typed as text there (spec: Editor key precedence). The editor layer intercepts Tab/Shift+Tab itself because there is no autocomplete provider.

Review tab: Up/Down/j/k move between Submit / Elaborate / Cancel; Enter executes; digits only move the highlight. Single-press digits that immediately submit/cancel were rejected as too easy to hit by accident.

### 5. Completion and cancellation — one path

`open-ask-form.ts` owns a single `finish(outcome)` where `outcome ∈ submit | elaborate | cancel | abort`. It is idempotent (first call wins), removes the abort listener, completes the dialog, and returns the serialized result. Callers:

- Review Submit / Elaborate / Cancel actions.
- `onDismissRequest`: if the form is dirty (any answer, custom/text draft saved, note, or defer) and not armed, arm + show notice and veto; otherwise `finish('cancel')`. Any other key disarms.
- `signal` abort listener → `finish('abort')`.

After the form resolves, `cancel` (user-initiated) calls `ctx.abort()`; `abort` does not (already aborting). Both serialize to `cancelled: true` with empty `answers`.

### 6. Result contract and model text

`details` is exactly the spec's structured result. `content` is one text part built by `format.ts`:

```
ask_user: <title?>
Database: SQLite
Name: pi-ask

Skipped - the user has no preference. Choose sensibly, prefer the recommended option, and state your choice:
  Logging (recommended: Pino)

Deferred - the user has not decided. Do not assume an answer. Continue only work that does not depend on it, then ask these in chat at the end of your turn:
  deploy: Where should we deploy?
    - fly: Fly.io
    - railway: Railway
    - (or the user's own answer)
    note: leaning toward Fly, need to check pricing
```

Each outcome instruction appears only when that outcome occurs and is stated once per section (answered lines, then a Skipped section, then a Deferred section), not repeated per question. Elaborate prepends the clarification block (each note with question/option context) and the clarify-then-re-ask instruction. Cancel: `User cancelled the question form. Nothing was approved.` The non-TUI fallback reuses the deferred-question formatter for all questions under a "interactive input unavailable; ask manually" header. Sharing that formatter keeps deferral and fallback wording identical.

### 7. Tool registration and gating

Register `ask_user` at extension load (so `renderCall`/`renderResult` exist for restored history), then on every `session_start` call `PiToolManager.addActive` / `removeActive` from `config.getAskUser().enabled` — the multiverse pattern. `execute` also guards: if disabled, throw a "ask_user is disabled" error (defensive against stale activation). `index.ts` registers after the config `session_start` handler (existing ordering note).

Config follows `tmux_popup`: `AskUserConfigSchema = { enabled: boolean default false }`, partial schema with `enabled?`, `ConfigSchema.ask_user.default({ enabled: false })`, `ConfigLoader.getAskUser()` and a shallow merge in `mergeConfig`. Regenerate `assets/config.schema.json` with `bun run buildSchema`.

### 8. Rendering details

- **Options list** uses the library's list viewport helpers so long lists scroll (pi-ask had no paging here).
- **Preview questions** render a split pane inside the tab: side-by-side at ≥ 90 columns, stacked below; the pane scrolls with Ctrl+U/Ctrl+D via the scheme's `page-*` actions. Inline `preview` text only — no `previewFile` in v1.
- **Tab labels**: `label`, suffixed with `✓` answered, `⏸` deferred, `•` has note.
- **Transcript**: `renderCall` → `ask_user 3 question(s) (Database, Name, Deploy)`; `renderResult` → per-question `✓ Database: SQLite`, `· Logging: skipped`, `⏸ Deploy: deferred`, or warning-colored `Cancelled` / `Invalid input`.
- Working indicator hidden (`setWorkingVisible(false)`) while the form is open, restored in `finally`.

## Risks / Trade-offs

- [Library drift from pi-qol] → additions are optional and documented in `UPSTREAM.md`; existing consumer tests must stay green.
- [`j`/`k` navigate in the form but type text in editors] → hints change with context; editors always own printable keys, so no silent data loss.
- [Esc in an editor returns to navigation while Esc in navigation cancels] → dirty-cancel double press prevents a stray second Esc from losing work.
- [Deferred questions rely on model compliance to ask at end of turn] → instruction is carried in the result text at the moment it applies (prompt guidelines stay concise), with full question text included so the model can ask verbatim.
- [Skip = "model decides" may pick something unwanted] → model is instructed to state its choice so the user can correct it.
- [Blocking form holds the editor] → defer exists precisely to release it quickly; background mode remains a future option.
- [Large inline `preview` text] → rendered through the scrolling pane; content size is the model's responsibility (no file reads in v1).

## Migration Plan

Additive and opt-in (`ask_user.enabled` defaults to `false`). Rollback = disable in config or revert; no persisted data beyond normal session tool results.
