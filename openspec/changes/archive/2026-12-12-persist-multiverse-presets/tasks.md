# Tasks

## 1. Selection record

- [x] 1.1 Add `PRESET_SELECTION_CUSTOM_TYPE` and `PRESET_SELECTION_VERSION` to `src/extensions/multiverse/constants.ts`; verify via the import in task 1.2 and `bun run` typecheck (project's tsc script).
- [x] 1.2 Create `src/extensions/multiverse/agents/preset-selection.ts` with the zod record schema, `restorePresetSelection(entries)` (physical order, branch-independent, skips malformed/unsupported), and `recordPresetSelection(selection, append)`; verify with new `test/extensions/multiverse/agents/preset-selection.test.ts` covering latest-wins across branches, baseline vs. named `default`, malformed, unsupported version, empty.
- [x] 1.3 Extend `SubAgentModelResolver.reset(config, restored?)` to accept a restored selection while `currentSelection()` still falls back to baseline for a removed preset; verify in `test/extensions/multiverse/agents/subagent-model-resolver.test.ts`.

## 2. Shared parent action

- [x] 2.1 Extract the model/reasoning logic from the `select-preset` branch in `multiverse.extension.ts` into a helper returning success/failure with the existing notifications; verify existing "parent action" tests in `activation.test.ts` still pass unchanged.
- [x] 2.2 Use the helper in manual confirmation, appending a record only after success (select then append); failure appends nothing and leaves the selection; baseline confirmation appends a baseline record. Verify with activation tests for success, refusal, missing model, cancel, child, and baseline.

## 3. Session start behavior

- [x] 3.1 Implement a freshness check (reason `startup`/`new`, no selection record, entries limited to model/thinking-level/session metadata); verify with a unit test table including CLI-resume-style startup with messages, SDK-seeded metadata only, `reload`, `resume`, `fork`, and missing reason.
- [x] 3.2 On every `session_start` for parent sessions: restore the latest record; otherwise initialize from config; if fresh, apply the `defaultPreset.megamind` action once via the helper and record the initial effective selection (baseline included) regardless of action outcome. Verify with activation tests for fresh success, fresh failure (notify, lineup kept, host unchanged, record written), fresh baseline/unknown name, legacy no record, malformed-only, reload/resume/fork, and no re-application on a second start.
- [x] 3.3 Child sessions read, write, and apply nothing; disabled Multiverse does nothing. Verify with activation tests.
- [x] 3.4 Refresh `latestCtx` and per-session role/selection state on every `session_start`, including after the once-only activation; verify with a test that starts two sessions with different contexts/entries and checks the hotkey handler uses the latter and selection does not leak.

## 4. Tests and docs

- [x] 4.1 Update `activation.test.ts` harness to pass an event `reason`, seed entries, and reflect record appends; rewrite the "resets on session start" and "does not call host setters on initialization" expectations to the new semantics. Verify the whole multiverse suite passes.
- [x] 4.2 Update `docs/multiverse.md` (config `defaultPreset` line, parent action section, selection lifecycle) for persistence, fresh-only automatic application, failure behavior, and manual `/model` independence; verify by reading for conflicts with "Non-persistent" or "defaultPreset ... only selects the lineup" wording via grep.
- [x] 4.3 Run the project's typecheck, lint (biome), and test commands from `package.json`; confirm all pass, then `openspec validate persist-multiverse-presets --strict`.
