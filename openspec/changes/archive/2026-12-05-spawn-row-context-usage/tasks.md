# Tasks

## 1. Capture and persist context usage

- [x] 1.1 Add optional `contextTokens?: number | null` and `contextWindow?: number` to `ChildTelemetry` in `src/extensions/multiverse/results/child-interaction.ts` with a doc comment (user-only, branch occupancy at settle time); verify `bun run typecheck` (or `tsc --noEmit`) passes and existing fixtures in `test/extensions/multiverse/interaction-fixture.ts` still compile without the new fields
- [x] 1.2 In `ChildRuntime` (`src/extensions/multiverse/runtime/child-runtime.ts`), read `runtime.session.getContextUsage?.()` inside a try/catch before `runtime.session.dispose()` and include `contextTokens`/`contextWindow` in the returned telemetry only when the window is positive; verify with new cases in `test/extensions/multiverse/runtime/child-runtime.test.ts`: usage recorded on success, recorded on failure/abort when available, omitted when the session returns `undefined`, and omitted (no throw) when `getContextUsage` throws or is missing
- [x] 1.3 Verify the model-facing envelope is unchanged: add/extend an assertion in the results/envelope tests that a telemetry object carrying context fields produces identical model-facing content

## 2. Render on settled spawn rows

- [x] 2.1 Add a pure `formatContextUsage(telemetry)` → `{ text, tone } | undefined` helper in `src/extensions/multiverse/tools/spawn/spawn-result.component.ts` using `formatTokens` from `src/libs/format/tokens.ts`, with tones `dim` (< 30), `warning` (>= 30), `error` (>= 70); verify unit tests in `test/extensions/multiverse/tools/spawn/spawn-result.component.test.ts` cover `9.9%/500k`, `1.0M` window, the 29.9/30/69.9/70 boundaries, and `undefined` for missing/`null` tokens or non-positive window
- [x] 2.2 In `renderRow()`, append `separator + theme.fg(tone, text)` to the activity line when the row phase is `replied` or `failed` and the helper returns a value; verify component tests: replied row renders `22 tools · ↩ replied · 9.9%/500k` with the segment styled like the timer, warning/error styling at thresholds, no segment for queued/running rows, no segment for interactions without context fields (older persisted details), and segment present for rows rebuilt via `buildSpawnRows()` from persisted details only
- [x] 2.3 Update the spawn row description and example tree in `docs/multiverse.md` (around the "activity line carries..." paragraph) to describe the context segment, its 30%/70% coloring, and when it is omitted; verify the doc example matches the rendered format from 2.2

## 3. Integration

- [x] 3.1 Run the full test suite and lint (`bun test`, `bunx biome check`) and verify both pass
- [x] 3.2 Add a changeset (`bun run changeset`) describing the spawn-row context usage display and verify the file exists under `.changeset/`

## Workflow follow-up

- Archive the change after review, syncing the `multiverse-tools` delta into the main spec.
