# Design

## Context

See `proposal.md` for motivation and exact target prompt text, and `specs/` for behavioral requirements.

Two areas of `src/extensions/multiverse/` are touched:
1. **Prompt assembly & bundled metadata:** `orchestrator/orchestrator-prompts/megamind.ts` builds Megamind's prompt from module-level static constants (`MEGAMIND_INTRO`, `MEGAMIND_WORKFLOW`, `MEGAMIND_SPAWN_TOOL_GUIDE`) plus dynamic `<subagents>` and `<spawn_limits>` sections. Bundled subagent metadata lives in YAML frontmatter under `agents/subagent-prompts/*.md`.
2. **Preset switching & Pi Vim key events:** `constants.ts` defines `PI_VIM_KEY_EVENT_ID = piVimKeyEventId(COMMAND_NAME)` (`pi.vimKeys.event:pi-arsenal.multiverse`), and `activateMultiverse` in `multiverse.extension.ts` binds `pi.events.on(PI_VIM_KEY_EVENT_ID, ...)` only while Multiverse is enabled. Currently, preset confirmation (`applyParentAction` -> `modelResolver.select` -> `recordSelection` -> `refreshPresetStatus`) is inline inside `openModal`.

## Goals / Non-Goals

**Goals:**
- Keep all Megamind static prompt sections as module-level constants so static text reuse and determinism remain intact.
- Share a single preset-application path between modal confirmation and Pi Vim key-event cycling so validation, parent-model switching, recording, and status refresh never drift.
- Guard async preset cycling against re-entrant key presses and same-process session switches.

**Non-Goals:**
- Adding a reverse-cycle (`prev_preset`) key event or slash-command arguments for `/multiverse`.
- Changing preset configuration schema, persistence format (`arsenal-multiverse-preset`), or modal UI.
- Modifying subagent child prompt bodies (only parent-facing YAML `metadata` in `fixer.md` and `explorer.md` changes).

## Decisions

### 1. Event ID convention
- **Choice:** Export `PI_VIM_CYCLE_PRESET_KEY_EVENT_ID = piVimKeyEventId(COMMAND_NAME, ['cycle_preset'])` from `src/extensions/multiverse/constants.ts`, producing `pi.vimKeys.event:pi-arsenal.multiverse.cycle_preset`.
- **Rationale:** Reuses `src/constants.ts`'s existing `piVimKeyEventId(type, extra)` helper, keeping all `pi-arsenal` Pi Vim key events under a uniform namespace.
- **Alternative considered:** Separate `next_preset` / `prev_preset` events. Rejected for now because a single forward-cycle event with wrap-around covers typical small preset lists with one keybinding.

### 2. Shared preset-application & cycle helpers
- **Choice:**
  - Extract `buildPresetSelections(config)` returning `[{ kind: 'baseline' }, ...Object.keys(config.presets ?? {}).map(name => ({ kind: 'named', name }))]` and a pure `nextPresetSelection(selections, current)` helper (comparing by `kind` and `name`, so a named preset called `"default"` never collides with `{ kind: 'baseline' }`).
  - Extract `applyPresetSelection(ctx, selection): Promise<boolean>` inside `activateMultiverse` to run `applyParentAction` -> `modelResolver.select` -> `recordSelection` -> `refreshPresetStatus`, used by both `openModal` confirmation and `cyclePreset`.
- **Rationale:** Guarantees identical failure semantics (failed parent model action records nothing and leaves the previous preset active) and identical persistence/status updates across both entry points.

### 3. Re-entrancy and session-transition safety during async cycling
- **Choice:** Track `let presetCycleInFlight = false` inside `activateMultiverse`, set it around `cyclePreset(latestCtx)` in a `try/finally`, and verify `latestCtx === ctx` after `await applyParentAction(...)` before committing `select` / `recordSelection` / `refreshPresetStatus` / notification.
- **Rationale:** `applyParentAction` awaits `pi.setModel(...)`. Without a guard, rapid key presses could interleave switches or commit a stale switch after a session transition.
- **Alternative considered:** Queuing rapid key presses. Rejected because queuing multiple `setModel` calls creates sluggish, confusing delayed switches when tapping a hotkey.

### 4. Toast feedback on key-event switch
- **Choice:** After a successful key-event cycle, emit `ctx.ui.notify` with the new preset label (e.g., `multiverse: preset -> <name>` or `multiverse: preset -> [default]`). When no named presets are configured, emit a brief info notice (`multiverse: no named presets configured.`) without recording a change.
- **Rationale:** When cycling onto `[default]`, the `🧠 <preset-name>` footer status is cleared per `multiverse-presets` spec; a brief toast confirms the switch took effect.

### 5. Prompt structure & test compatibility
- **Choice:** Apply the exact prompt text from `proposal.md`, keeping `MEGAMIND_INTRO` starting with `\nYou are a workflow manager for coding work.` and keeping `<subagents>`, `<spawn_limits>`, `<workflow>`, and `<spawn_tool_guide>` ordering intact.
- **Rationale:** Preserves existing prompt-structure invariants (`Static Megamind prompt text is reused`, `Megamind prompt describes skill grants`) while eliminating all pro-delegation contradictions.

## Risks / Trade-offs

- **[Risk] Over-correcting into under-delegation on some models** -> Mitigation: `<delegation_gate>` includes explicit positive delegation triggers (context isolation, real parallel speedup on substantial decoupled units, specialist fit, continuity) and a calm reminder not to grind through broad discovery or large multi-module edits serially.
- **[Risk] A broken preset mid-cycle blocks reaching later presets via hotkey** -> Mitigation: Matches existing modal-confirmation spec (*Failed confirmation records nothing*); users can still jump directly to another preset via `/multiverse` `[Presets]`.
